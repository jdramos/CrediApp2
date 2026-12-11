import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { View, StyleSheet, FlatList, BackHandler } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Text,
  TextInput,
  Card,
  Button,
  Chip,
  ActivityIndicator,
  HelperText,
  Divider,
  IconButton,
} from "react-native-paper";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import DateWheelPicker from "../components/DateWheelPicker";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import ViewShot, { captureRef } from "react-native-view-shot";
import { shareImage } from "../utils/shareImage";
import { SessionContext } from "../auth/SessionContext";
import { searchCustomers, getCustomer } from "../api/customerApi";
import { getCustomerActiveLoans, getLoanDetail } from "../api/loanApi";
import { simulatePayment, createPayment, recordUsdReceipt } from "../api/paymentApi";
import { uploadPaymentEvidence } from "../api/paymentEvidenceApi";
import { isNetworkError } from "../api/credimasterClient";
import { enqueue } from "../offline/queue";
import { persistLocalFile } from "../offline/filePersist";
import { pickImage } from "../utils/imagePicker";
import SignatureModal from "../components/SignatureModal";
import AddressLines from "../components/AddressLines";
import { ensureWorkday } from "../tracking/workday";
import { useSync } from "../offline/SyncProvider";
import { loadPaymentMethods, searchCachedCustomers, cachedLoansOfCustomer, cachedLoan } from "../offline/paymentData";
import { useBusinessDayStatus } from "../hooks/useBusinessDayStatus";
import { useTenantLogo } from "../hooks/useTenantLogo";
import BusinessDayBanner from "../components/BusinessDayBanner";
import { confirmAction } from "../utils/confirm";
import { money, toNumber, formatAmountInput, usd as usdMoney, fxRate } from "../utils/format";
import { loadUsdRate } from "../utils/usdRate";
import { buildFlatReceiptRows, buildReceiptRows, formatReceiptNumber, installmentDetailRows, totalBalanceBefore } from "../utils/receipt";
import { buildPaymentMessage, openSms, phoneOf, sendReceiptImageWhatsApp } from "../utils/contact";
import { buildShortPaymentSms, sendAutoPaymentSms } from "../utils/paymentSms";
import PaymentReceiptCard from "../components/PaymentReceiptCard";
import PaymentSummaryReceiptCard from "../components/PaymentSummaryReceiptCard";
import usePaymentReceiptSummary from "../hooks/usePaymentReceiptSummary";
import { todayISO } from "../utils/date";
import { printReceipt, buildPaymentReceiptLines } from "../utils/printer";
import { COLORS } from "../theme/colors";
import CopyableId from "../components/CopyableId";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import { withCode } from "../utils/customerLabel";
import KeyboardAwareScroll from "../components/KeyboardAwareScroll";
import { localSymbol, localCurrencyName } from "../utils/countryProfile";

const BREAKDOWN_MAP = [
  ["principal", "Capital"],
  ["interest", "Interés"],
  ["default_interest", "Interés moratorio"],
  ["insurance", "Seguro"],
  ["fee", "Cargos"],
  ["other", "Otros"],
];

function buildBreakdownRows(applied) {
  if (!applied) return [];
  return BREAKDOWN_MAP
    .filter(([key]) => applied[key] != null && Number(applied[key]) > 0)
    .map(([key, label]) => ({ label, value: applied[key] }));
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl, gap: SPACING.md },
  header: { fontWeight: "800", color: COLORS.text },
  sub: { color: COLORS.muted, marginTop: 2 },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    ...SHADOW.card,
  },
  row: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    marginTop: SPACING.sm,
  },
  name: { fontWeight: "700", color: COLORS.text },
  muted: { color: COLORS.muted, marginTop: 2 },
  balance: { color: COLORS.primary, fontWeight: "800", fontSize: 18 },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs },
  breakdownRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
});

const STEPS = ["Cliente", "Crédito", "Monto", "Listo"];

// Sin señal el registro de un pago sigue: cliente y crédito salen de la cartera guardada en el
// teléfono y el pago queda en la cola (se envía solo al volver la señal).
const OFFLINE_SEARCH_NOTICE = "Sin conexión: se busca solo en la cartera guardada en el teléfono.";
const OFFLINE_PAY_NOTICE = "Sin conexión: el saldo es el de la última vez que se descargó la cartera. El pago se guarda en el teléfono y se envía solo cuando vuelva la señal.";
const OFFLINE_NO_DATA = "Sin conexión y este cliente o crédito no está en la cartera guardada en el teléfono. Abra la cartera una vez con señal para poder cobrar sin conexión.";

// Cuántos clientes de la búsqueda muestran ya sus créditos (uno por consulta).
const MAX_PREVIEW_CUSTOMERS = 6;
const MAX_PREVIEW_LOANS = 3;

// En mora = días de mora O cuota vencida con valor pendiente (viernes sin pagar: 0 días, pero ya debe).
const isLate = (l) => Number(l?.days_overdue) > 0 || (Number(l?.overdue_installments) > 0 && Number(l?.overdue_amount) > 0);

// Atrasado + la cuota que vence hoy. El servidor manda due_today_amount; si no viene (servidor anterior o
// cartera guardada vieja) se arma con lo vencido más la próxima cuota cuando es la de hoy.
const dueUntilToday = (l) => {
  if (l?.due_today_amount != null) return Number(l.due_today_amount) || 0;
  const dueIsToday = String(l?.next_payment_date || "").slice(0, 10) === todayISO();
  return Number(l?.overdue_amount || 0) + (dueIsToday ? Number(l?.next_installment_amount || 0) : 0);
};

// "Autorizado C$ 5,000.00 · Semanal · 4% mensual · Flat · 3 meses". Cada dato
// se omite si el servidor no lo trae (backend sin actualizar).
function loanTermsLine(l) {
  const authorized = Number(l.approved_amount ?? l.amount ?? 0);
  const rate = Number(l.interest_rate);
  const term = Number(l.term_months);
  return [
    authorized > 0 ? `Autorizado ${money(authorized)}` : null,
    l.frequency_name || l.frequency || null,
    Number.isFinite(rate) && l.interest_rate != null ? `${rate}% mensual` : null,
    l.interest_type || null,
    Number.isFinite(term) && term > 0 ? `${term} ${term === 1 ? "mes" : "meses"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Créditos activos del cliente dentro del resultado de la búsqueda, para ver
// el saldo y si está en mora antes de entrar al cliente. loans: undefined =
// cargando, null = no se pudo consultar, [] = sin créditos activos.
function CustomerLoansPreview({ loans }) {
  if (loans === undefined) {
    return <Text style={[styles.muted, { marginTop: SPACING.xs }]}>Cargando créditos…</Text>;
  }
  if (loans === null) return null;
  if (loans.length === 0) {
    return <Text style={[styles.muted, { marginTop: SPACING.xs }]}>Sin créditos activos con saldo.</Text>;
  }
  return (
    <View style={{ marginTop: SPACING.xs, gap: SPACING.xs }}>
      {loans.slice(0, MAX_PREVIEW_LOANS).map((l) => {
        const daysOverdue = Number(l.days_overdue || 0);
        return (
          <View
            key={String(l.id || l.loan_id)}
            style={{
              borderTopWidth: 1,
              borderTopColor: COLORS.border,
              paddingTop: SPACING.xs,
            }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={styles.name}>Crédito #{l.credit_code || l.id || l.loan_id}</Text>
              {daysOverdue > 0 && (
                <Chip
                  compact
                  style={{ backgroundColor: COLORS.dangerSoft }}
                  textStyle={{ color: COLORS.danger, fontWeight: "700" }}
                >
                  Mora {daysOverdue}d
                </Chip>
              )}
            </View>
            <Text style={{ color: COLORS.primary, fontWeight: "800" }}>
              {money(l.display_balance ?? l.current_balance)}{" "}
              <Text style={{ color: COLORS.muted, fontWeight: "400" }}>saldo pendiente</Text>
            </Text>
            {loanTermsLine(l) ? <Text style={styles.muted}>{loanTermsLine(l)}</Text> : null}
            {isLate(l) && l.overdue_amount != null ? (
              <Text style={{ color: COLORS.danger, fontSize: 12 }}>
                Vencido: {money(l.overdue_amount)}
              </Text>
            ) : null}
            {l.next_installment_amount != null && (
              <Text style={styles.muted}>
                Próxima cuota: {money(l.next_installment_amount)}
                {l.next_payment_date ? ` — vence ${String(l.next_payment_date).slice(0, 10)}` : ""}
              </Text>
            )}
          </View>
        );
      })}
      {loans.length > MAX_PREVIEW_LOANS && (
        <Text style={styles.muted}>y {loans.length - MAX_PREVIEW_LOANS} crédito(s) más</Text>
      )}
    </View>
  );
}

function StepHeader({ step, onBack, title, right }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: SPACING.sm }}>
      {!!onBack && step < 3 && <IconButton icon="arrow-left" onPress={onBack} style={{ margin: 0 }} accessibilityLabel="Volver" />}
      <View style={{ flex: 1 }}>
        <Text variant="headlineSmall" style={styles.header}>{title}</Text>
        <Text style={styles.sub}>Paso {step + 1} de {STEPS.length}: {STEPS[step]}</Text>
      </View>
      {right}
    </View>
  );
}

// Forma de pago que se marca por defecto: siempre "Efectivo" (lo habitual en
// campo); si el catálogo no la trae, la primera de la lista.
const defaultMethod = (list) =>
  list.find((m) => String(m.name || "").trim().toLowerCase() === "efectivo") || list[0];

export default function PaymentsScreen({ route }) {
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const { refreshPendingCount } = useSync();
  const canView = session?.permissions?.includes("pagos.ver");
  const canCreate = session?.permissions?.includes("pagos.insertar");

  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  // Aviso (no es un error): se está trabajando con los datos guardados porque no hay señal.
  const [notice, setNotice] = useState("");

  // Paso 1: cliente
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [customer, setCustomer] = useState(null);
  // Créditos de cada cliente de la búsqueda, por id (ver CustomerLoansPreview).
  const [loansByCustomer, setLoansByCustomer] = useState({});

  // Con los resultados ya a la vista, se consultan los créditos de los
  // primeros clientes. Se espera un momento para no consultar por cada letra
  // que se teclea, y lo ya consultado no se repite.
  const requestedPreviews = useRef(new Set());
  useEffect(() => {
    if (step !== 0) return undefined;
    const timer = setTimeout(() => {
      results
        .slice(0, MAX_PREVIEW_CUSTOMERS)
        .filter((c) => !requestedPreviews.current.has(c.id))
        .forEach((c) => {
          requestedPreviews.current.add(c.id);
          getCustomerActiveLoans(session.token, c.id)
            .then((res) => setLoansByCustomer((prev) => ({ ...prev, [c.id]: res?.loans || [] })))
            .catch(() => {
              // Sin señal u otro fallo: se deja sin mostrar y se puede reintentar al volver a buscar.
              requestedPreviews.current.delete(c.id);
              setLoansByCustomer((prev) => ({ ...prev, [c.id]: null }));
            });
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [results, step, session.token]);

  // Paso 2: crédito
  const [loans, setLoans] = useState([]);
  const [loadingLoans, setLoadingLoans] = useState(false);
  const [loan, setLoan] = useState(null);

  // Paso 3: monto
  const [amount, setAmount] = useState("");
  // Cobro en dólares: el cliente entrega US$ en efectivo y se aplican a su crédito en
  // córdobas al tipo de cambio de COMPRA de la institución de hoy (lo fija el
  // supervisor). `amount` es lo que se teclea (C$ o US$ según `currency`).
  const [currency, setCurrency] = useState("NIO");
  const [usdRate, setUsdRate] = useState(null); // { enabled, available, buy_rate, message }
  const [date, setDate] = useState(todayISO());
  const [showDate, setShowDate] = useState(false);
  const [methods, setMethods] = useState([]);
  const [methodId, setMethodId] = useState(null);

  const isCash = String(methods.find((m) => m.id === methodId)?.name || "").trim().toLowerCase() === "efectivo";
  const usdMode = currency === "USD" && isCash && !!usdRate?.available;
  const typedAmount = toNumber(amount);
  // Monto aplicado al crédito, siempre en córdobas.
  const amountNio = usdMode ? Math.round(typedAmount * usdRate.buy_rate * 100) / 100 : typedAmount;
  const usdInfo = usdMode ? { foreign_amount: typedAmount, fx_rate: usdRate.buy_rate } : null;

  const switchCurrency = (next) => {
    setCurrency(next);
    setAmount("");
    setBreakdown(null);
  };
  const [breakdown, setBreakdown] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [sharing, setSharing] = useState(false);
  const [smsBusy, setSmsBusy] = useState(false);
  // SMS automático al cliente: { state: "sending" | "sent" | "failed" | "disabled" | "unavailable", error? }
  const [autoSms, setAutoSms] = useState(null);
  const receiptShotRef = useRef(null);
  const [evidence, setEvidence] = useState({}); // { PHOTO: "sent"|"queued", SIGNATURE: ... }
  const [evidenceBusy, setEvidenceBusy] = useState(null);
  const [signatureVisible, setSignatureVisible] = useState(false);

  const businessDayStatus = useBusinessDayStatus(session.token, loan?.branch_id, session?.user?.branches);
  const logoUrl = useTenantLogo(session.token);
  // Recibo «resumen del crédito» (Dcredit): solo si la empresa lo activó y el pago ya está en el servidor.
  const receiptSummary = usePaymentReceiptSummary(session.token, result?.pendingOffline ? null : result?.payment_id);

  // Precarga el monto con lo que debe hasta hoy (atrasado + cuota de hoy); si no
  // debe nada, con la próxima cuota (next_installment_amount, de
  // LoanController.js::getOne), para que el cobrador no tenga que
  // escribirlo a mano en el caso normal de "vengo a cobrar la cuota" —
  // sigue siendo editable por si el pago es parcial o distinto.
  useEffect(() => {
    if (!canCreate || step < 2) return undefined;
    let cancelled = false;
    loadUsdRate(session.token)
      .then((r) => !cancelled && setUsdRate(r))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [session.token, canCreate, step]);

  // Si lo que falta por pagar es menos que ese monto, se precarga el saldo (no se puede cobrar más de lo que debe).
  // `display_balance` es el saldo total del plan (capital + interés que falta) de los créditos de interés fijo; en los
  // de interés sobre saldo no existe y no se topa, porque ahí el saldo es solo capital y la última cuota lleva además
  // el interés del período.
  const defaultAmountFor = (loanData) => {
    const due = dueUntilToday(loanData);
    let amt = due > 0 ? due : Number(loanData?.next_installment_amount ?? loanData?.installment ?? 0);
    const balance = loanData?.display_balance != null ? Number(loanData.display_balance) : null;
    if (balance != null && Number.isFinite(balance) && balance > 0 && balance < amt) amt = balance;
    amt = Math.round(amt * 100) / 100;
    return amt > 0 ? formatAmountInput(String(amt)) : "";
  };

  // Llegó desde "Estado de cuenta" con un cliente/crédito ya elegido —
  // saltamos búsqueda y selección de crédito, directo al monto.
  useEffect(() => {
    const prefill = route?.params?.prefill;
    if (!prefill?.loanId) return;

    setCustomer({
      id: prefill.customerId,
      customer_name: prefill.customerName,
      customer_code: prefill.customerCode,
      identification: prefill.customerIdentification,
      home_address: prefill.homeAddress,
      business_address: prefill.businessAddress,
      cellphone: prefill.cellphone,
      telephone: prefill.telephone,
    });
    setError("");

    (async () => {
      try {
        setLoadingLoans(true);
        let loanData;
        try {
          const res = await getLoanDetail(session.token, prefill.loanId);
          loanData = res?.data || res;
        } catch (e) {
          if (!isNetworkError(e)) throw e;
          // Sin señal: se cobra con los datos de la cartera guardada.
          loanData = await cachedLoan(session.user.id, prefill.loanId);
          if (!loanData) throw e;
          setNotice(OFFLINE_PAY_NOTICE);
        }
        setLoan(loanData);
        setAmount(defaultAmountFor(loanData));
        setStep(2);

        // Este flujo salta directo al paso 2 sin pasar por pickCustomer, que
        // es quien normalmente llena `loans` -- sin esto, si el cobrador
        // presiona "atrás" para volver al paso 1, lo encuentra vacío y ve
        // "este cliente no tiene créditos activos" aunque sí los tenga.
        const [list, loansRes] = await Promise.all([
          loadPaymentMethods(session.token, session.user.id),
          prefill.customerId
            ? getCustomerActiveLoans(session.token, prefill.customerId).catch(() => null)
            : Promise.resolve(null),
        ]);
        setMethods(list);
        if (list.length) setMethodId(defaultMethod(list).id);
        if (loansRes) setLoans(loansRes?.loans || []);
        else if (prefill.customerId) setLoans(await cachedLoansOfCustomer(session.user.id, prefill.customerId));
      } catch (e) {
        setError(isNetworkError(e) ? OFFLINE_NO_DATA : e?.message ?? "Error cargando el crédito");
      } finally {
        setLoadingLoans(false);
      }
    })();
  }, [route?.params?.prefill, session.token]);

  // Retroceder fuera del registro: vuelve a la pantalla de donde se vino ("Mis cobros", la
  // cartera del cliente...). Si esta es la primera de la pila (se entró por la pestaña Pagos),
  // se cambia por "Mis cobros" para no dejar un ciclo entre las dos.
  const leave = useCallback(() => {
    if ((navigation.getState()?.routes?.length || 1) > 1) navigation.goBack();
    else navigation.replace("PaymentHistory");
  }, [navigation]);

  // El botón atrás del teléfono retrocede un paso del registro (monto → crédito → cliente)
  // en vez de salir y perder lo avanzado; en el primer paso y en el final sale.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (step === 1) setStep(0);
        else if (step === 2) setStep(1);
        else leave();
        return true;
      });
      return () => sub.remove();
    }, [step, leave]),
  );

  // "Registrar otro pago": vuelve a la ruta de cobro (Mi cartera), de donde se elige al siguiente
  // cliente; si ya está en la pila de esta pestaña se regresa a ella en vez de apilar otra.
  const goToRoute = () => {
    reset();
    if (typeof navigation.popTo === "function") navigation.popTo("ClientPortfolio");
    else navigation.navigate("ClientPortfolio");
  };

  const reset = () => {
    setStep(0);
    setError("");
    setNotice("");
    setQuery("");
    setResults([]);
    setCustomer(null);
    setLoansByCustomer({});
    requestedPreviews.current.clear();
    setLoans([]);
    setLoan(null);
    setAmount("");
    setCurrency("NIO");
    setDate(todayISO());
    setMethods([]);
    setMethodId(null);
    setBreakdown(null);
    setResult(null);
    setAutoSms(null);
    setEvidence({});
    setEvidenceBusy(null);
    setSignatureVisible(false);
  };

  const onSearchChange = async (text) => {
    setQuery(text);
    setError("");
    setNotice("");
    if (text.trim().length < 2) {
      setResults([]);
      return;
    }
    try {
      setSearching(true);
      const res = await searchCustomers(session.token, text.trim());
      setResults(res?.data || []);
    } catch (e) {
      if (isNetworkError(e)) {
        // Sin señal: se busca dentro de la cartera guardada.
        const found = await searchCachedCustomers(session.user.id, text.trim());
        setResults(found);
        setNotice(found.length ? OFFLINE_SEARCH_NOTICE : `${OFFLINE_SEARCH_NOTICE} No hay coincidencias.`);
      } else {
        setError(e?.message ?? "Error buscando clientes");
      }
    } finally {
      setSearching(false);
    }
  };

  const pickCustomer = async (c) => {
    setCustomer(c);
    setError("");
    setNotice("");
    setStep(1);
    try {
      setLoadingLoans(true);
      const res = await getCustomerActiveLoans(session.token, c.id);
      setLoans(res?.loans || []);
    } catch (e) {
      if (isNetworkError(e)) {
        const list = await cachedLoansOfCustomer(session.user.id, c.id);
        setLoans(list);
        if (list.length) setNotice(OFFLINE_PAY_NOTICE);
        else setError(OFFLINE_NO_DATA);
      } else {
        setError(e?.message ?? "Error cargando créditos del cliente");
      }
    } finally {
      setLoadingLoans(false);
    }
  };

  const pickLoan = async (l) => {
    setLoan(l);
    setError("");
    setNotice("");
    setStep(2);
    try {
      // getCustomerActiveLoans (active-summary) no trae next_installment_amount
      // -- se busca el detalle completo del crédito para precargar el monto,
      // igual que en el flujo por prefill. Sin señal se sigue con lo que ya se tiene
      // (la lista, completada con la cartera guardada) y las formas de pago guardadas.
      const [list, detailRes] = await Promise.all([
        loadPaymentMethods(session.token, session.user.id),
        getLoanDetail(session.token, l.id || l.loan_id).catch((e) => {
          if (isNetworkError(e)) return null;
          throw e;
        }),
      ]);
      setMethods(list);
      if (list.length) setMethodId(defaultMethod(list).id);

      const loanData = detailRes?.data || detailRes;
      if (loanData) {
        setLoan(loanData);
        setAmount(defaultAmountFor(loanData));
      } else {
        const fromCache = await cachedLoan(session.user.id, l.id || l.loan_id);
        const merged = { ...(fromCache || {}), ...l };
        setLoan(merged);
        setAmount(defaultAmountFor(merged));
        setNotice(OFFLINE_PAY_NOTICE);
      }
    } catch (e) {
      setError(e?.message ?? "Error cargando formas de pago");
    }
  };

  const onSimulate = async () => {
    setError("");
    setNotice("");
    const amt = amountNio;
    if (!amt || amt <= 0) {
      setError("Ingrese un monto válido");
      return;
    }
    try {
      setSimulating(true);
      const res = await simulatePayment(session.token, {
        loan_id: loan.id || loan.loan_id,
        payment_date: date,
        payment_amount: amt,
      });
      setBreakdown(res?.data || res);
    } catch (e) {
      if (isNetworkError(e)) {
        setNotice("Sin conexión: no se puede calcular el desglose ahora. Puede confirmar el pago igual; se guarda en el teléfono y se aplica al enviarse.");
      } else {
        setError(e?.message ?? "No se pudo calcular el desglose");
      }
    } finally {
      setSimulating(false);
    }
  };

  const submitPayment = async () => {
    setError("");
    const amt = amountNio;
    const payload = {
      loan_id: loan.id || loan.loan_id,
      branch_id: loan.branch_id,
      payment_date: date,
      payment_amount: amt,
      payment_method_id: methodId,
    };
    try {
      setSaving(true);
      const res = await createPayment(session.token, payload);
      const created = res?.data || res;
      // Cobro en dólares: el pago ya quedó en C$; ahora se asientan los US$ recibidos.
      // Sin señal en este momento, el asiento queda en la cola y se envía solo.
      if (usdInfo) {
        try {
          await recordUsdReceipt(session.token, { payment_id: created.payment_id, ...usdInfo });
        } catch (usdErr) {
          if (isNetworkError(usdErr)) {
            await enqueue({
              type: "PAYMENT_USD",
              label: `Dólares del pago — crédito #${loan?.id || loan?.loan_id}`,
              payload: { payment_id: created.payment_id, ...usdInfo },
            });
            refreshPendingCount();
          } else {
            setError(`El pago se registró, pero no se pudieron asentar los dólares: ${usdErr?.message}. Avisá a tu supervisor.`);
          }
        }
      }
      setResult({ ...created, usd: usdInfo });
      setStep(3);
      runAutoSms(created);
    } catch (e) {
      if (isNetworkError(e)) {
        confirmAction(
          "Sin conexión",
          "No se pudo conectar al servidor. ¿Guardar este pago para enviarlo automáticamente cuando vuelva la señal?",
          async () => {
            const clientReferenceId = `pay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            await enqueue({
              type: "PAYMENT",
              label: `Pago ${usdInfo ? usdMoney(typedAmount) : money(amt)} — crédito #${loan?.id || loan?.loan_id}`,
              payload: { ...payload, client_reference_id: clientReferenceId, ...(usdInfo ? { usd: usdInfo } : {}) },
            });
            refreshPendingCount();
            setResult({ pendingOffline: true, clientReferenceId, usd: usdInfo });
            setStep(3);
          },
          { confirmText: "Guardar" },
        );
        return;
      }
      setError(e?.message ?? "No se pudo registrar el pago");
    } finally {
      setSaving(false);
    }
  };

  // Guarda la evidencia (foto o firma) del cobro recién hecho. Pago en línea:
  // se sube con su payment_id y, si no hay señal, se encola. Pago encolado
  // sin conexión: se encola con su client_reference_id (el servidor la
  // asocia cuando el pago ya exista, ver paymentEvidenceController.js).
  const attachEvidence = async (kind, file) => {
    if (!file) return;
    setError("");
    setEvidenceBusy(kind);
    const ids = result?.pendingOffline
      ? { client_reference_id: result.clientReferenceId }
      : { payment_id: result?.payment_id };
    const queueIt = async () => {
      const stableUri = await persistLocalFile(file.uri, file.name);
      await enqueue({
        type: "PAYMENT_EVIDENCE",
        label: `${kind === "SIGNATURE" ? "Firma" : "Foto"} del pago — crédito #${loan?.id || loan?.loan_id}`,
        payload: { ...ids, kind, file: { ...file, uri: stableUri } },
      });
      refreshPendingCount();
      setEvidence((e) => ({ ...e, [kind]: "queued" }));
    };
    try {
      if (result?.pendingOffline) {
        await queueIt();
      } else {
        try {
          await uploadPaymentEvidence(session.token, { file, kind, ...ids });
          setEvidence((e) => ({ ...e, [kind]: "sent" }));
        } catch (e) {
          if (!isNetworkError(e)) throw e;
          await queueIt();
        }
      }
    } catch (e) {
      setError(e?.message ?? "No se pudo guardar la evidencia");
    } finally {
      setEvidenceBusy(null);
    }
  };

  const onAddPhoto = async () => {
    try {
      const file = await pickImage();
      await attachEvidence("PHOTO", file);
    } catch (e) {
      setError(e?.message ?? "No se pudo obtener la foto");
    }
  };

  const onSaveSignature = async (file) => {
    setSignatureVisible(false);
    await attachEvidence("SIGNATURE", file);
  };

  const onShareReceipt = async () => {
    try {
      setSharing(true);
      const uri = await captureRef(receiptShotRef, { format: "png", quality: 0.95 });
      await shareImage(uri, "Comprobante de pago");
    } catch (e) {
      setError(e?.message ?? "No se pudo generar el comprobante para compartir");
    } finally {
      setSharing(false);
    }
  };

  // Avisa del pago al cliente por SMS o WhatsApp: abre la app con el texto listo
  // (se envía desde el teléfono del cobrador, sin servicio externo). El
  // teléfono sale del cliente seleccionado; si no vino en la búsqueda se
  // consulta su ficha.
  const resolvePhone = async () => {
    let phone = phoneOf(customer);
    if (!phone && customer?.id) {
      const res = await getCustomer(session.token, customer.id).catch(() => null);
      phone = phoneOf(res?.data?.customer);
    }
    return phone;
  };

  // SMS automático (por defecto): al grabar el pago se manda solo, con el plan del
  // teléfono del cobrador, un texto corto con el pago y el saldo. Si falla, el pago
  // ya quedó grabado: se avisa y se puede reintentar.
  // Saldo que se le dice al cliente en el aviso: crédito flat -> saldo total según el
  // plan (capital + interés que falta); sobre saldo -> saldo de capital.
  const noticeBalance = (r) => {
    const flat = (r?.loan?.is_flat_plan ?? loan?.interest_type === "Flat") && r?.loan?.display_balance != null;
    return flat
      ? { principalAfter: r.loan.display_balance, balanceLabel: "Saldo total" }
      : { principalAfter: r?.principal_balance_after, balanceLabel: "Saldo capital" };
  };

  const runAutoSms = async (created) => {
    setAutoSms({ state: "sending" });
    const phone = await resolvePhone();
    const message = buildShortPaymentSms({
      tenantName: session?.tenant?.commercial_name || session?.tenant?.legal_name,
      amount: amountNio,
      date,
      ...noticeBalance(created),
      loanLabel: loan?.credit_code || loan?.id || loan?.loan_id,
    });
    const res = await sendAutoPaymentSms({
      token: session.token,
      phone,
      message,
      paymentId: created?.payment_id,
      loanId: loan?.id || loan?.loan_id,
    });
    setAutoSms(res);
  };

  const sendNotice = async (open) => {
    try {
      setSmsBusy(true);
      const phone = await resolvePhone();
      const applied = result?.applied;
      await open(
        phone,
        buildPaymentMessage({
          tenantName: session?.tenant?.commercial_name || session?.tenant?.legal_name,
          amount: amountNio,
          date,
          loanLabel: loan?.credit_code || loan?.id || loan?.loan_id,
          principal: applied ? Number(applied.principal) || 0 : undefined,
          interest: applied ? Number(applied.interest) || 0 : undefined,
          ...noticeBalance(result),
          receiptNumber: formatReceiptNumber(result?.payment_id),
        }),
        { kind: "PAYMENT", paymentId: result?.payment_id, loanId: loan?.id || loan?.loan_id },
      );
    } finally {
      setSmsBusy(false);
    }
  };
  const onSendSms = () => sendNotice(openSms);
  // WhatsApp: se manda la imagen del comprobante, no un texto.
  const onSendWhatsApp = async () => {
    try {
      setSmsBusy(true);
      const phone = await resolvePhone();
      await sendReceiptImageWhatsApp(receiptShotRef, phone, {
        kind: "PAYMENT",
        paymentId: result?.payment_id,
        loanId: loan?.id || loan?.loan_id,
      });
    } catch (e) {
      setError(e?.message ?? "No se pudo generar el comprobante para WhatsApp");
    } finally {
      setSmsBusy(false);
    }
  };

  const onPrintReceipt = () => {
    printReceipt(
      buildPaymentReceiptLines({
        tenantName: session?.tenant?.commercial_name || session?.tenant?.legal_name,
        customerName: customer?.customer_name,
        customerCode: customer?.customer_code,
        customerIdentification: customer?.identification,
        customerHomeAddress: customer?.home_address,
        customerBusinessAddress: customer?.business_address,
        loanLabel: loan?.credit_code || loan?.id || loan?.loan_id,
        date,
        collectorName: session?.user?.full_name || session?.user?.user_name,
        amount: amountNio,
        breakdownRows: receiptRows,
        principalBalanceBefore: result?.principal_balance_before,
        principalBalanceAfter: result?.principal_balance_after,
        newBalance: result?.loan?.display_balance ?? result?.loan?.current_balance,
        flat: flatReceipt,
        totalBefore: receiptTotalBefore,
        installmentDetail: installmentDetailRows(result?.installments),
        receiptNumber: formatReceiptNumber(result?.payment_id),
      }),
    );
  };

  const onConfirm = async () => {
    setError("");
    const amt = amountNio;
    if (!amt || amt <= 0) {
      setError("Ingrese un monto válido");
      return;
    }
    if (!methodId) {
      setError("Seleccione una forma de pago");
      return;
    }
    // Jornada obligatoria (ver tracking/workday.js): se pide DESPUÉS de validar
    // los datos y ANTES de confirmar, para no interrumpir un formulario incompleto.
    if (!(await ensureWorkday(session, "pagos"))) return;
    const methodName = methods.find((m) => m.id === methodId)?.name || "";
    confirmAction(
      "Confirmar pago",
      `¿Registrar un pago de ${usdInfo ? `${usdMoney(typedAmount)} (${money(amt)} al tipo de cambio de compra ${fxRate(usdRate.buy_rate)})` : money(amt)} al crédito #${loan?.id || loan?.loan_id}${methodName ? ` por ${methodName}` : ""}?`,
      submitPayment,
    );
  };

  const breakdownRows = useMemo(() => buildBreakdownRows(breakdown?.applied || breakdown), [breakdown]);
  // Interés flat: el comprobante no desglosa capital e interés (saldo total anterior,
  // pago y nuevo saldo total). Sin la respuesta del servidor (pago sin conexión) no hay
  // saldos y se muestra como siempre.
  const flatReceipt = !!(result?.loan?.is_flat_plan ?? loan?.interest_type === "Flat") && result?.loan?.display_balance != null;
  const receiptRows = useMemo(
    () => (flatReceipt ? buildFlatReceiptRows(result?.applied) : buildReceiptRows(result?.applied)),
    [result, flatReceipt],
  );
  const receiptTotalBefore = flatReceipt ? totalBalanceBefore(result?.loan?.display_balance, result?.applied) : null;

  if (!canView && !canCreate) {
    return (
      <SafeAreaView style={[styles.safe, { alignItems: "center", justifyContent: "center", padding: SPACING.xl }]}>
        <MaterialCommunityIcons name="lock-outline" size={48} color={COLORS.muted} />
        <Text style={{ marginTop: SPACING.md, color: COLORS.muted, textAlign: "center" }}>
          No tenés permiso para registrar pagos.
        </Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAwareScroll contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {step === 0 && (
          <Animated.View entering={FadeIn} exiting={FadeOut}>
            <StepHeader
              step={0}
              title="Registrar pago"
              onBack={leave}
              right={
                canView && (
                  <View style={{ flexDirection: "row" }}>
                    <IconButton
                      icon="account-group-outline"
                      onPress={() => navigation.navigate("ClientPortfolio")}
                    />
                    <IconButton
                      icon="history"
                      onPress={() => navigation.navigate("PaymentHistory")}
                    />
                  </View>
                )
              }
            />
            <TextInput
              mode="outlined"
              label="Buscar cliente (nombre o cédula)"
              value={query}
              onChangeText={onSearchChange}
              autoCapitalize="none"
              style={{ backgroundColor: COLORS.card }}
              outlineStyle={{ borderRadius: RADIUS.md, borderColor: COLORS.border }}
              left={<TextInput.Icon icon="magnify" />}
            />
            <HelperText type="error" visible={!!error}>{error}</HelperText>
            {!!notice && <Text style={{ color: COLORS.warning, fontSize: 12, marginBottom: SPACING.xs }}>{notice}</Text>}
            {searching && <ActivityIndicator style={{ marginTop: SPACING.md }} />}
            <FlatList
              data={results}
              keyExtractor={(item) => String(item.id)}
              scrollEnabled={false}
              renderItem={({ item, index }) => (
                <Card style={styles.row} onPress={() => pickCustomer(item)}>
                  <Text style={styles.name}>{item.customer_name}</Text>
                  {!!item.customer_code && <Text style={styles.muted}>Código: {item.customer_code}</Text>}
                  <CopyableId label="Cédula: " value={item.identification} textStyle={styles.muted} />
                  <AddressLines customer={item} />
                  {index < MAX_PREVIEW_CUSTOMERS && <CustomerLoansPreview loans={loansByCustomer[item.id]} />}
                </Card>
              )}
            />
          </Animated.View>
        )}

        {step === 1 && (
          <Animated.View entering={FadeInDown} exiting={FadeOut}>
            <StepHeader step={1} title={customer?.customer_name ? withCode(customer.customer_name, customer.customer_code) : "Créditos"} onBack={() => setStep(0)} />
            <HelperText type="error" visible={!!error}>{error}</HelperText>
            {!!notice && <Text style={{ color: COLORS.warning, fontSize: 12, marginBottom: SPACING.xs }}>{notice}</Text>}
            {loadingLoans && <ActivityIndicator style={{ marginTop: SPACING.md }} />}
            {!loadingLoans && loans.length === 0 && !error && (
              <Text style={{ color: COLORS.muted, marginTop: SPACING.md }}>
                Este cliente no tiene créditos activos con saldo.
              </Text>
            )}
            <FlatList
              data={loans}
              keyExtractor={(item) => String(item.id || item.loan_id)}
              scrollEnabled={false}
              renderItem={({ item }) => {
                const daysOverdue = Number(item.days_overdue || 0);
                const inArrears = isLate(item);
                return (
                <Card style={styles.row} onPress={() => pickLoan(item)}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <View>
                      <Text style={styles.name}>Crédito #{item.credit_code || item.id || item.loan_id}</Text>
                      {!!item.branch_name && <Text style={styles.muted}>{item.branch_name}</Text>}
                    </View>
                    {inArrears && (
                      <Chip
                        compact
                        style={{ backgroundColor: COLORS.dangerSoft }}
                        textStyle={{ color: COLORS.danger, fontWeight: "700" }}
                      >
                        Mora {daysOverdue}d
                      </Chip>
                    )}
                  </View>
                  <Text style={styles.balance}>{money(item.display_balance ?? item.current_balance)}</Text>
                  <Text style={styles.muted}>Saldo pendiente</Text>
                  {loanTermsLine(item) ? <Text style={[styles.muted, { marginTop: SPACING.xs }]}>{loanTermsLine(item)}</Text> : null}
                  {inArrears && (
                    <Text style={{ color: COLORS.danger, fontSize: 12, marginTop: SPACING.xs }}>
                      {item.overdue_installments} cuota{item.overdue_installments === 1 ? "" : "s"} vencida
                      {item.overdue_installments === 1 ? "" : "s"}
                      {item.oldest_overdue_date ? `, la más antigua desde ${String(item.oldest_overdue_date).slice(0, 10)} (${daysOverdue}d)` : ""}
                      {" — "}{money(item.overdue_amount)}
                    </Text>
                  )}
                  {item.next_installment_amount != null && (
                    <Text style={[styles.muted, { marginTop: SPACING.xs }]}>
                      Próxima cuota a vencer: {money(item.next_installment_amount)}
                      {item.next_payment_date ? ` — vence ${String(item.next_payment_date).slice(0, 10)}` : ""}
                    </Text>
                  )}
                </Card>
                );
              }}
            />
          </Animated.View>
        )}

        {step === 2 && (
          <Animated.View entering={FadeInDown} exiting={FadeOut}>
            <StepHeader step={2} title="Monto a pagar" onBack={() => setStep(1)} />
            <BusinessDayBanner status={businessDayStatus} />

            <View style={styles.card}>
              <Text style={styles.muted}>Crédito #{loan?.id || loan?.loan_id}</Text>
              <Text style={styles.balance}>{money(loan?.display_balance ?? loan?.current_balance)}</Text>
              <Text style={styles.muted}>Saldo pendiente</Text>
            </View>

            {isCash && usdRate?.enabled && (
              <View style={[styles.chipsRow, { marginTop: SPACING.md }]}>
                <Chip selected={currency === "NIO"} showSelectedCheck={false} onPress={() => switchCurrency("NIO")} style={{ backgroundColor: currency === "NIO" ? COLORS.primarySoft : COLORS.card }}>
                  {localSymbol()} {localCurrencyName()}
                </Chip>
                <Chip
                  selected={currency === "USD"}
                  showSelectedCheck={false}
                  disabled={!usdRate.available}
                  icon="currency-usd"
                  onPress={() => switchCurrency("USD")}
                  style={{ backgroundColor: currency === "USD" ? COLORS.primarySoft : COLORS.card }}
                >
                  US$ Dólares
                </Chip>
              </View>
            )}
            {isCash && usdRate?.enabled && !usdRate.available && (
              <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: SPACING.xs }}>
                {usdRate.message || "Para recibir dólares el supervisor debe registrar el tipo de cambio de compra de hoy."}
              </Text>
            )}
            <TextInput
              mode="outlined"
              label={usdMode ? "Dólares recibidos (US$)" : "Monto"}
              value={amount}
              onChangeText={(t) => { setAmount(formatAmountInput(t)); setBreakdown(null); }}
              keyboardType="decimal-pad"
              style={{ backgroundColor: COLORS.card, marginTop: SPACING.md }}
              outlineStyle={{ borderRadius: RADIUS.md, borderColor: COLORS.border }}
              left={<TextInput.Icon icon="cash" />}
            />
            {Number(loan?.overdue_amount) > 0 && (
              <Text style={{ color: COLORS.danger, fontSize: 12, marginTop: SPACING.xs }}>
                Debe hasta hoy {money(dueUntilToday(loan))} · en mora {money(loan.overdue_amount)}
              </Text>
            )}
            {usdMode && (
              <Text style={{ color: COLORS.primary, fontSize: 12, fontWeight: "700", marginTop: SPACING.xs }}>
                Tipo de cambio de compra: {localSymbol()} {fxRate(usdRate.buy_rate)} por US$ 1 · equivale a {money(amountNio)}
                {usdRate.fromCache ? " (tipo de cambio guardado, sin conexión)" : ""}
              </Text>
            )}

            <Button
              mode="outlined"
              onPress={() => setShowDate(true)}
              style={{ marginTop: SPACING.sm, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
              icon="calendar"
            >
              {date}
            </Button>
            <DateWheelPicker
              visible={!!showDate}
              title="Fecha del pago"
              value={date}
              minYear={new Date().getFullYear() - 3}
              maxYear={new Date().getFullYear() + 1}
              onCancel={() => setShowDate(false)}
              onConfirm={(iso) => {
                setShowDate(false);
                if (iso) setDate(iso);
              }}
            />

            <Text style={{ marginTop: SPACING.md, fontWeight: "700", color: COLORS.text }}>Forma de pago</Text>
            <View style={styles.chipsRow}>
              {methods.map((m) => (
                <Chip
                  key={m.id}
                  selected={methodId === m.id}
                  onPress={() => {
                    setMethodId(m.id);
                    if (currency === "USD" && String(m.name || "").trim().toLowerCase() !== "efectivo") switchCurrency("NIO");
                  }}
                  style={{ backgroundColor: methodId === m.id ? COLORS.primarySoft : COLORS.card }}
                >
                  {m.name || m.description}
                </Chip>
              ))}
            </View>

            <HelperText type="error" visible={!!error}>{error}</HelperText>
            {!!notice && <Text style={{ color: COLORS.warning, fontSize: 12, marginBottom: SPACING.xs }}>{notice}</Text>}

            <Button
              mode="outlined"
              onPress={onSimulate}
              loading={simulating}
              disabled={simulating}
              style={{ marginTop: SPACING.md, borderRadius: RADIUS.md }}
            >
              Ver desglose
            </Button>

            {breakdownRows.length > 0 && (
              <Animated.View entering={FadeInDown} style={[styles.card, { marginTop: SPACING.md }]}>
                <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>
                  Cómo se aplica el pago
                </Text>
                {breakdownRows.map((r) => (
                  <View key={r.label} style={styles.breakdownRow}>
                    <Text style={{ color: COLORS.muted }}>{r.label}</Text>
                    <Text style={{ fontWeight: "600", color: COLORS.text }}>{money(r.value)}</Text>
                  </View>
                ))}
              </Animated.View>
            )}

            {canCreate && (
              <Button
                mode="contained"
                onPress={onConfirm}
                loading={saving}
                disabled={saving}
                style={{ marginTop: SPACING.lg, borderRadius: RADIUS.md }}
                contentStyle={{ height: 46 }}
                labelStyle={{ fontWeight: "700" }}
              >
                Confirmar pago
              </Button>
            )}
          </Animated.View>
        )}

        {step === 3 && (
          <Animated.View entering={FadeIn} style={{ gap: SPACING.md }}>
            <View style={{ alignItems: "center", gap: SPACING.sm, paddingTop: SPACING.md }}>
              <MaterialCommunityIcons
                name={result?.pendingOffline ? "cloud-upload-outline" : "check-decagram"}
                size={56}
                color={result?.pendingOffline ? COLORS.warning : COLORS.success}
              />
              <Text variant="headlineSmall" style={{ fontWeight: "800", color: COLORS.text }}>
                {result?.pendingOffline ? "Pago guardado sin conexión" : "Pago registrado"}
              </Text>
              {result?.pendingOffline && (
                <Chip
                  icon="cloud-sync-outline"
                  style={{ backgroundColor: COLORS.warningSoft }}
                  textStyle={{ fontWeight: "700" }}
                >
                  Se enviará solo cuando vuelva la señal
                </Chip>
              )}
            </View>

            <ViewShot ref={receiptShotRef} options={{ format: "png", quality: 0.95 }} style={{ gap: SPACING.md, backgroundColor: COLORS.bg }}>
              {receiptSummary ? (
                <PaymentSummaryReceiptCard
                  tenantName={session?.tenant?.commercial_name || session?.tenant?.legal_name}
                  logoUrl={logoUrl}
                  summary={receiptSummary}
                  customer={customer}
                  amount={amountNio}
                  balance={result?.loan?.display_balance ?? result?.loan?.current_balance}
                />
              ) : (
              <PaymentReceiptCard
                tenantName={session?.tenant?.commercial_name || session?.tenant?.legal_name}
                logoUrl={logoUrl}
                pendingOffline={!!result?.pendingOffline}
                customer={customer}
                loanLabel={loan?.credit_code || loan?.id || loan?.loan_id}
                date={date}
                collectorName={session?.user?.full_name || session?.user?.user_name}
                receiptNumber={formatReceiptNumber(result?.payment_id)}
                usd={result?.usd}
                amount={amountNio}
                rows={receiptRows}
                principalBefore={result?.principal_balance_before}
                principalAfter={result?.principal_balance_after}
                newBalance={result?.loan?.display_balance ?? result?.loan?.current_balance}
                flat={flatReceipt}
                totalBefore={receiptTotalBefore}
                installmentDetail={installmentDetailRows(result?.installments)}
              />
              )}
            </ViewShot>

            <HelperText type="error" visible={!!error}>{error}</HelperText>

            <View style={styles.card}>
              <Text style={{ fontWeight: "800", color: COLORS.text }}>Respaldo del cobro</Text>
              <Text style={styles.muted}>Opcional: una foto o la firma del cliente quedan guardadas junto al pago.</Text>
              <View style={{ flexDirection: "row", gap: SPACING.xs, marginTop: SPACING.xs }}>
                <Button
                  mode={evidence.PHOTO ? "contained-tonal" : "outlined"}
                  icon={evidence.PHOTO ? "check" : "camera-outline"}
                  onPress={onAddPhoto}
                  disabled={!!evidenceBusy || !!evidence.PHOTO}
                  loading={evidenceBusy === "PHOTO"}
                  style={{ flex: 1, borderRadius: RADIUS.md }}
                >
                  {evidence.PHOTO === "queued" ? "Foto (pendiente)" : evidence.PHOTO ? "Foto guardada" : "Foto"}
                </Button>
                <Button
                  mode={evidence.SIGNATURE ? "contained-tonal" : "outlined"}
                  icon={evidence.SIGNATURE ? "check" : "draw"}
                  onPress={() => setSignatureVisible(true)}
                  disabled={!!evidenceBusy || !!evidence.SIGNATURE}
                  loading={evidenceBusy === "SIGNATURE"}
                  style={{ flex: 1, borderRadius: RADIUS.md }}
                >
                  {evidence.SIGNATURE === "queued" ? "Firma (pendiente)" : evidence.SIGNATURE ? "Firma guardada" : "Firma"}
                </Button>
              </View>
            </View>

            <Button
              mode="outlined"
              icon="share-variant"
              onPress={onShareReceipt}
              loading={sharing}
              disabled={sharing}
              style={{ borderRadius: RADIUS.md }}
              contentStyle={{ height: 46 }}
            >
              Compartir comprobante (correo, otras apps)
            </Button>

            {(autoSms?.state === "sending" || autoSms?.state === "sent" || autoSms?.state === "failed") && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACING.xs,
                  padding: SPACING.sm,
                  borderRadius: RADIUS.md,
                  backgroundColor: autoSms.state === "failed" ? COLORS.dangerSoft : autoSms.state === "sent" ? COLORS.successSoft : COLORS.card,
                  borderWidth: 1,
                  borderColor: autoSms.state === "failed" ? COLORS.danger : autoSms.state === "sent" ? COLORS.success : COLORS.border,
                }}
              >
                <Text style={{ flex: 1, color: autoSms.state === "failed" ? COLORS.danger : COLORS.text }}>
                  {autoSms.state === "sending"
                    ? "Enviando SMS al cliente…"
                    : autoSms.state === "sent"
                      ? "SMS enviado al cliente con su pago y saldo."
                      : `SMS no enviado: ${autoSms.error || "error desconocido"}`}
                </Text>
                {autoSms.state === "failed" && (
                  <Button compact mode="text" onPress={() => runAutoSms(result)}>
                    Reintentar
                  </Button>
                )}
              </View>
            )}

            <View style={{ flexDirection: "row", gap: SPACING.xs }}>
              <Button
                mode="outlined"
                icon="message-text-outline"
                onPress={onSendSms}
                loading={smsBusy}
                disabled={smsBusy}
                style={{ flex: 1, borderRadius: RADIUS.md }}
                contentStyle={{ height: 46 }}
              >
                SMS al cliente
              </Button>
              <Button
                mode="outlined"
                icon="whatsapp"
                onPress={onSendWhatsApp}
                disabled={smsBusy}
                style={{ flex: 1, borderRadius: RADIUS.md }}
                contentStyle={{ height: 46 }}
              >
                WhatsApp
              </Button>
            </View>

            <Button
              mode="outlined"
              icon="printer-outline"
              onPress={onPrintReceipt}
              style={{ borderRadius: RADIUS.md }}
              contentStyle={{ height: 46 }}
            >
              Imprimir (impresora Bluetooth)
            </Button>

            <Button mode="contained" onPress={goToRoute} style={{ borderRadius: RADIUS.md }} contentStyle={{ height: 46 }}>
              Registrar otro pago
            </Button>
          </Animated.View>
        )}

        <Divider style={{ marginTop: SPACING.lg, opacity: 0 }} />
      </KeyboardAwareScroll>
      <SignatureModal visible={signatureVisible} onDismiss={() => setSignatureVisible(false)} onSave={onSaveSignature} />
    </SafeAreaView>
  );
}
