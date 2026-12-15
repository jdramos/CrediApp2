import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { View, StyleSheet, FlatList, Alert, Image } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, TextInput, Card, Button, Chip, ActivityIndicator, HelperText, IconButton, Checkbox, Portal, Modal } from "react-native-paper";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import DateWheelPicker from "../components/DateWheelPicker";
import { SessionContext } from "../auth/SessionContext";
import { searchCustomers, getCustomer, saveCustomerGuarantees, getCustomerInfoUpdate } from "../api/customerApi";
import { getAccessibleBranches } from "../api/branchApi";
import { createLoanRequest, simulateLoan, updateLoanRequest, getLoanDetail, getCustomerActiveLoans, getRenewalQuote } from "../api/loanApi";
import { summarizeSchedule } from "../utils/loanSimulation";
import { getLoanCatalogs } from "../api/conamiApi";
import { getFrecuencies } from "../api/frecuencyApi";
import { getPromotersByBranch } from "../api/promoterApi";
import { getCollectorsByBranch } from "../api/collectorApi";
import { getCustomerGuarantees } from "../api/guaranteesApi";
import { uploadGuaranteePhoto, listGuaranteePhotos } from "../api/guaranteePhotoApi";
import { getCustomerChecklist, uploadCustomerDocument } from "../api/customerDocumentApi";
import { getCurrentEvaluation } from "../api/customerEvaluationApi";
import { getCreditPolicies } from "../api/creditPolicyApi";
import { getLoanProducts, getLoanCustomFields, getIdentityStatus, getReprestamoEligibility, getInsuranceOptions } from "../api/loanFormApi";
import {
  availableProductsFor,
  productViolationsMessage,
  productPrefill,
  insurancePremium,
  chargeFromProduct,
  lockedValues,
  frequenciesOf,
} from "../utils/loanProducts";
import { fieldsInSection, firstCustomFieldError, customFieldsPayload, validateCustomFieldValues } from "../utils/customFields";
import CustomFieldInputs from "../components/CustomFieldInputs";
import LoanAlerts, { isIdentityFrozen } from "../components/LoanAlerts";
import InfoUpdateBanner, { isInfoUpdateBlocked, BLOCKED_MESSAGE } from "../components/InfoUpdateBanner";
import LoanRiskSummary from "../components/LoanRiskSummary";
import RenewalDeductionCard, { renewalProblem } from "../components/RenewalDeductionCard";
import LoanGuarantorPicker from "../components/LoanGuarantorPicker";
import { getGuarantorCandidates, getLoanGuarantors, addLoanGuarantor, removeLoanGuarantor } from "../api/loanGuarantorsApi";
import ChargeField from "../components/ChargeField";
import { CHARGE_MODES, amountFromPercent, modeFromSaved, percentForPayload } from "../utils/chargeMode";
import CatalogPickerField from "../components/CatalogPickerField";
import GuaranteeExtraFields, { guaranteeExtraPayload, guaranteeExtraSummary } from "../components/GuaranteeExtraFields";
import useKeyboardModalStyle from "../components/useKeyboardModalStyle";
import { pickImage } from "../utils/imagePicker";
import { isNetworkError } from "../api/credimasterClient";
import { persistLocalFile } from "../offline/filePersist";
import { enqueue } from "../offline/queue";
import { cachedFetch } from "../offline/cache";
import { searchCachedCustomers } from "../offline/paymentData";
import { isLocalCustomerId } from "../offline/localCustomers";
import { useSync } from "../offline/SyncProvider";
import { useBusinessDayStatus } from "../hooks/useBusinessDayStatus";
import BusinessDayBanner from "../components/BusinessDayBanner";
import { confirmAction } from "../utils/confirm";
import { money, toNumber, formatAmountInput } from "../utils/format";
import { todayISO } from "../utils/date";
import { COLORS } from "../theme/colors";
import CopyableId from "../components/CopyableId";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import { withCode } from "../utils/customerLabel";
import KeyboardAwareScroll from "../components/KeyboardAwareScroll";
import { localSymbol } from "../utils/countryProfile";

const STEPS = ["Cliente", "Crédito", "Garantías", "Confirmar", "Listo"];

// Los 11 catálogos "complementarios" del crédito (igual que el
// acordeón "Datos complementarios del crédito" en la web). id_garantia
// NO está acá: se deriva de si el usuario eligió garantías (paso 2),
// igual que hace la web (useLoanForm.js), no es un select libre.
const COMPLEMENTARY_FIELDS = [
  { key: "id_tipo_credito", label: "Tipo de crédito", catalogKey: "tiposCredito" },
  { key: "id_destino_credito", label: "Destino del crédito", catalogKey: "destinosCredito", labelField: "description" },
  { key: "id_linea", label: "Línea", catalogKey: "lineas" },
  { key: "id_modalidad_credito", label: "Modalidad de crédito", catalogKey: "modalidadesCredito" },
  { key: "id_moneda", label: "Moneda", catalogKey: "monedas" },
  { key: "id_origen_recursos", label: "Origen de recursos", catalogKey: "origenesRecursos" },
  { key: "id_sindicado", label: "Sindicado", catalogKey: "sindicados" },
  { key: "id_tipo_agrupacion_credito", label: "Tipo de agrupación", catalogKey: "tiposAgrupacionCredito" },
  { key: "id_sector_economico", label: "Sector económico", catalogKey: "sectoresEconomicos" },
  { key: "id_met_atencion", label: "Método de atención", catalogKey: "metodosAtencion" },
  { key: "id_tipo_zona", label: "Tipo de zona", catalogKey: "tiposZona" },
];

const isDefaultRow = (row) => row?.is_default === 1 || row?.is_default === "1" || row?.is_default === "Y";

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl, gap: SPACING.md },
  header: { fontWeight: "800", color: COLORS.text },
  sub: { color: COLORS.muted, marginTop: 2 },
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
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    ...SHADOW.card,
  },
  cardTitle: { fontWeight: "800", color: COLORS.text, marginBottom: SPACING.xs },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs },
  successWrap: { alignItems: "center", justifyContent: "center", flex: 1, gap: SPACING.md, padding: SPACING.xl },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
});

// Filas de loan_guarantors -> { id (cliente fiador), rowId (fila a quitar), label }.
const guarantorRows = (rows) =>
  (Array.isArray(rows) ? rows : []).map((r) => ({ id: r.customer_id ?? `row${r.id}`, rowId: r.id, label: r.full_name || "Fiador" }));

function StepHeader({ step, onBack, title }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: SPACING.sm }}>
      {onBack && <IconButton icon="arrow-left" onPress={onBack} style={{ margin: 0 }} />}
      <View style={{ flex: 1 }}>
        <Text variant="headlineSmall" style={styles.header}>{title}</Text>
        <Text style={styles.sub}>Paso {step + 1} de {STEPS.length}: {STEPS[step]}</Text>
      </View>
    </View>
  );
}

const money2 = (n) => (n ? money(n) : null);

// Cuota estimada de la solicitud (misma tabla de amortización que el
// simulador: el servidor aplica el tipo de interés de la empresa). Es una
// ayuda para que el cliente sepa cuánto pagará; no cambia lo que se envía.
function QuoteCard({ quote, frequency, showHint }) {
  if (!quote) {
    if (!showHint) return null;
    return (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Cuota estimada</Text>
        <Text style={{ color: COLORS.muted }}>Completá monto, plazo, frecuencia y tasa de interés para ver la cuota.</Text>
      </View>
    );
  }
  const s = quote.summary;
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Cuota estimada</Text>
      {quote.loading && !s ? (
        <ActivityIndicator style={{ alignSelf: "flex-start" }} />
      ) : quote.error || !s ? (
        <Text style={{ color: COLORS.muted }}>
          {quote.offline
            ? "Sin conexión: la cuota se calcula cuando haya señal. La solicitud se puede guardar igual."
            : "No se pudo calcular la cuota con estos datos."}
        </Text>
      ) : (
        <View style={{ opacity: quote.loading ? 0.5 : 1 }}>
          <Text style={{ color: COLORS.primary, fontWeight: "800", fontSize: 26 }}>{money(s.installment)}</Text>
          <Text style={{ color: COLORS.muted }}>
            {s.installments} cuota{s.installments === 1 ? "" : "s"}{frequency?.name ? ` · ${frequency.name}` : ""}
          </Text>
          {Math.abs(s.lastInstallment - s.installment) >= 0.01 && (
            <Text style={{ color: COLORS.muted, fontSize: 12 }}>Última cuota: {money(s.lastInstallment)}</Text>
          )}
          <View style={styles.summaryRow}>
            <Text style={{ color: COLORS.muted }}>Total a pagar</Text>
            <Text style={{ color: COLORS.text, fontWeight: "700" }}>{money(s.total)}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={{ color: COLORS.muted }}>Primera cuota</Text>
            <Text style={{ color: COLORS.text, fontWeight: "600" }}>{s.firstDate}</Text>
          </View>
          <Text style={{ color: COLORS.muted, fontSize: 11, marginTop: SPACING.xs }}>
            Cálculo estimado: la cuota final la define el sistema al aprobar el crédito.
          </Text>
        </View>
      )}
    </View>
  );
}

export default function NewLoanRequestScreen({ route, navigation }) {
  // Datos que trae el simulador de crédito (opcional): precargan el paso del crédito.
  const sim = route?.params?.sim;
  // Modo edición: la solicitud pendiente que el originador quiere corregir (se abre desde el detalle).
  const editLoanId = route?.params?.editLoanId ?? null;
  const [editError, setEditError] = useState("");
  // Las garantías ya ligadas a ESTA solicitud cuentan como disponibles (el servidor las marca comprometidas).
  const asOwn = (rows) =>
    (rows || []).map((g) =>
      editLoanId && String(g.committed_loan_id) === String(editLoanId) ? { ...g, is_committed: false, available_value: g.value } : g,
    );
  const { session } = useContext(SessionContext);
  // Crédito sin interés (tasa 0%): solo con el permiso especial (dueño,
  // 2026-11-12; el servidor también lo exige).
  const canZeroRate = (session?.permissions || []).includes("especial.creditos.tasa_cero");
  const { refreshPendingCount } = useSync();
  const guaranteeModalStyle = useKeyboardModalStyle({ backgroundColor: COLORS.card, margin: SPACING.lg, borderRadius: RADIUS.lg, padding: SPACING.md });
  const [step, setStep] = useState(route?.params?.editLoanId ? 1 : 0);

  // Cliente
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [customer, setCustomer] = useState(null);

  // Catálogos
  const [branches, setBranches] = useState([]);
  const [branchId, setBranchId] = useState(null);
  const businessDayStatus = useBusinessDayStatus(session.token, branchId, session?.user?.branches);
  const [frecuencies, setFrecuencies] = useState([]);
  const [loanCatalogs, setLoanCatalogs] = useState({});
  const [promoters, setPromoters] = useState([]);
  const [collectors, setCollectors] = useState([]);
  const [guarantees, setGuarantees] = useState([]);
  const [evaluation, setEvaluation] = useState(null);
  const [policies, setPolicies] = useState({});

  // Datos del crédito
  const [amount, setAmount] = useState(sim?.amount ? formatAmountInput(String(sim.amount)) : "");
  const [term, setTerm] = useState(sim?.term ? String(sim.term) : "");
  const [frequencyId, setFrequencyId] = useState(sim?.frequencyId ?? null);
  const [requestDate, setRequestDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(todayISO());
  const [showDate, setShowDate] = useState(null); // "request" | "due" | "first" | null
  // Primera cuota (dueño, 2026-11-12): se sugiere la de la tabla y se puede
  // cambiar. Sugerida (auto) no se envía: al desembolsar otro día se recalcula.
  const [firstPaymentDate, setFirstPaymentDate] = useState("");
  const [firstPaymentAuto, setFirstPaymentAuto] = useState(true);
  // Casilla «Interés de la primera cuota según los días» (CREDILIX 2026-12-14,
  // igual que la web): con la política quincenal_primera_cuota_proporcional,
  // en quincenal flat; marcada por defecto, se puede desmarcar por crédito.
  const [prorateFirst, setProrateFirst] = useState(true);
  const [interestRate, setInterestRate] = useState(sim?.interestRate ? String(sim.interestRate) : "");
  const [defaultedRate, setDefaultedRate] = useState("");
  const [fee, setFee] = useState(sim?.fee ? formatAmountInput(String(sim.fee)) : "");
  const [insurance, setInsurance] = useState(sim?.insurance ? formatAmountInput(String(sim.insurance)) : "");
  const [otherCharges, setOtherCharges] = useState(sim?.otherCharges ? formatAmountInput(String(sim.otherCharges)) : "");
  const [deduction, setDeduction] = useState("");
  // Comisión, cargos administrativos y deducción: monto fijo o % del monto del crédito (igual que la web).
  // fee / otherCharges / deduction siguen guardando el monto en moneda; en modo % se calculan desde el %.
  const [feeMode, setFeeMode] = useState(CHARGE_MODES.AMOUNT);
  const [feePct, setFeePct] = useState("");
  const [otherMode, setOtherMode] = useState(CHARGE_MODES.AMOUNT);
  const [otherPct, setOtherPct] = useState("");
  const [deductionMode, setDeductionMode] = useState(CHARGE_MODES.AMOUNT);
  const [deductionPct, setDeductionPct] = useState("");
  // Seguro escogido en la solicitud (igual que la web, 2026-11-13). insuranceChoice: "" = el del producto;
  // "none" = sin seguro; id = ese seguro. insuranceMode: "" = la del producto; CUOTAS / DESEMBOLSO.
  const [insuranceOptions, setInsuranceOptions] = useState({ enabled: false, data: [] });
  const [insuranceChoice, setInsuranceChoice] = useState("");
  const [insuranceMode, setInsuranceMode] = useState("");
  const [beneficiaryName, setBeneficiaryName] = useState("");
  const [beneficiaryRelationship, setBeneficiaryRelationship] = useState("");
  const [promoterId, setPromoterId] = useState(null);
  const [vendorId, setVendorId] = useState(null);
  const [showExtra, setShowExtra] = useState(false);
  const [extra, setExtra] = useState({});

  // Como en la web: producto financiero (si la empresa los usa), datos adicionales (campos personalizados del
  // crédito) y avisos del cliente (cédula, represtamo, deuda actual).
  const [products, setProducts] = useState([]);
  const [productsRegulated, setProductsRegulated] = useState(true);
  const [productId, setProductId] = useState(null);
  const [customFields, setCustomFields] = useState([]);
  const [customValues, setCustomValues] = useState({});
  const [customErrors, setCustomErrors] = useState({});
  const [identityStatus, setIdentityStatus] = useState(null);
  // Expediente del cliente (vencido = no se envía si la empresa lo bloquea).
  const [infoStatus, setInfoStatus] = useState(null);
  const [represtamo, setRepresamo] = useState(null);
  const [activeSummary, setActiveSummary] = useState(null);
  // «Descontar el saldo completo de un crédito vigente» (renews_loan_id), igual
  // que la web. Al modificar también se puede marcar o quitar, salvo en
  // prórrogas/refinanciamientos/reestructuraciones (Credilix, 2026-11-24).
  const [renewsLoanId, setRenewsLoanId] = useState(null);
  const [renewalAllowed, setRenewalAllowed] = useState(!route?.params?.editLoanId);
  const [renewalQuote, setRenewalQuote] = useState({ loading: false, data: null, error: "", offline: false });

  // Garantías
  const [selectedGuaranteeIds, setSelectedGuaranteeIds] = useState([]);
  // Fiadores (solo si la empresa los usa: política guarantor_requirement_mode distinta de NO_APLICA).
  const [policiesLoaded, setPoliciesLoaded] = useState(false);
  const [guarantorCandidates, setGuarantorCandidates] = useState([]);
  const [selectedGuarantors, setSelectedGuarantors] = useState([]); // solicitud nueva: [{ id, label }] (id = cliente fiador)
  const [savedGuarantors, setSavedGuarantors] = useState([]); // al modificar: los ya vinculados [{ id, rowId, label }]
  const [guarantorBusy, setGuarantorBusy] = useState(false);
  const [showAddGuarantee, setShowAddGuarantee] = useState(false);
  const [newArticle, setNewArticle] = useState("");
  const [newSeries, setNewSeries] = useState("");
  const [newBrand, setNewBrand] = useState("");
  const [newValue, setNewValue] = useState("");
  const [newExtra, setNewExtra] = useState({}); // modelo, color, años de uso, estado y ubicación (como la web)
  const [savingGuarantee, setSavingGuarantee] = useState(false);
  const [uploadingGuaranteeId, setUploadingGuaranteeId] = useState(null);
  // Fotos de la garantía que se está creando (aún sin guardar: se pueden
  // cambiar o quitar) y fotos ya subidas de cada garantía ({ [id]: [{ id, url }] }).
  const [newPhotos, setNewPhotos] = useState([]);
  const [guaranteePhotos, setGuaranteePhotos] = useState({});
  const MAX_NEW_PHOTOS = 6;

  // Documentos del cliente
  const [checklist, setChecklist] = useState([]);
  const [uploadingCode, setUploadingCode] = useState(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await getAccessibleBranches(session.token);
        const list = res?.data || [];
        setBranches(list);
        if (list[0]) setBranchId(list[0].id);
      } catch (e) {
        setError(e?.message ?? "Error cargando sucursales");
      }
    })();

    // Best-effort: estos catálogos requieren permisos aparte
    // (catalogos.ver) — si el usuario no los tiene, el picker
    // correspondiente simplemente no aparece.
    getFrecuencies(session.token).then((rows) => setFrecuencies(rows || [])).catch(() => {});
    getLoanCatalogs(session.token).then((data) => setLoanCatalogs(data || {})).catch(() => {});
    getCreditPolicies(session.token)
      .then((rows) => {
        const map = {};
        (rows || []).forEach((p) => { map[p.policy_key] = p.policy_value; });
        setPolicies(map);
        setPoliciesLoaded(true);
      })
      .catch(() => {});
  }, [session.token]);

  // Productos financieros y campos personalizados del crédito: la última respuesta se guarda para usarla sin señal.
  // Si la empresa no tiene ninguno, el formulario funciona como siempre.
  useEffect(() => {
    const key = (what) => `${session.user.id}:loanform:${what}`;
    cachedFetch(key("products"), () => getLoanProducts(session.token))
      .then((r) => {
        setProducts(Array.isArray(r.data?.data) ? r.data.data : []);
        setProductsRegulated(r.data?.regulated !== false);
      })
      .catch(() => setProducts([]));
    cachedFetch(key("insurance-options"), () => getInsuranceOptions(session.token))
      .then((r) => setInsuranceOptions({ enabled: Boolean(r.data?.enabled), data: Array.isArray(r.data?.data) ? r.data.data : [] }))
      .catch(() => setInsuranceOptions({ enabled: false, data: [] }));
    cachedFetch(key(`customfields:${editLoanId || "new"}`), () => getLoanCustomFields(session.token, editLoanId))
      .then((r) => {
        const d = r.data?.data || {};
        setCustomFields(Array.isArray(d.fields) ? d.fields : []);
        if (editLoanId && d.values && typeof d.values === "object") setCustomValues(d.values);
      })
      .catch(() => setCustomFields([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token, editLoanId]);

  useEffect(() => {
    if (!branchId) return;
    getPromotersByBranch(session.token, branchId).then((rows) => setPromoters(rows || [])).catch(() => setPromoters([]));
    getCollectorsByBranch(session.token, branchId).then((rows) => setCollectors(rows || [])).catch(() => setCollectors([]));
  }, [branchId, session.token]);

  // Gestor por omisión = el del usuario (users.collector_id). Sin gestor el
  // crédito no aparece en la cartera de la app del cobrador (JELDER, 2026-11-05:
  // créditos de Ruta 3 registrados desde la app quedaron sin gestor).
  const ownCollectorId = session?.user?.collector_id ?? null;
  useEffect(() => {
    if (vendorId != null || ownCollectorId == null) return;
    if (collectors.some((c) => Number(c.id) === Number(ownCollectorId))) setVendorId(Number(ownCollectorId));
  }, [collectors, ownCollectorId, vendorId]);

  useEffect(() => {
    if (!customer?.id) return;
    // Cliente creado sin señal: todavía no existe en el servidor, no hay nada que pedirle.
    if (isLocalCustomerId(customer.id)) return;
    // Se guarda la última respuesta de cada cliente que se abre: sin señal se usa esa copia.
    const key = (what) => `${session.user.id}:loanform:${what}:${customer.id}`;
    cachedFetch(key("evaluation"), () => getCurrentEvaluation(session.token, customer.id)).then((r) => setEvaluation(r.data)).catch(() => setEvaluation(null));
    cachedFetch(key("guarantees"), () => getCustomerGuarantees(session.token, customer.id)).then((r) => setGuarantees(asOwn(r.data || []))).catch(() => setGuarantees([]));
    cachedFetch(`${session.user.id}:loanform:guarantors`, () => getGuarantorCandidates(session.token))
      .then((r) => setGuarantorCandidates(Array.isArray(r.data) ? r.data : []))
      .catch(() => setGuarantorCandidates([]));
    cachedFetch(key("checklist"), () => getCustomerChecklist(session.token, customer.id)).then((r) => setChecklist(Array.isArray(r.data) ? r.data : [])).catch(() => setChecklist([]));
    // Avisos que también muestra la web: cédula vencida, represtamo y deuda actual con la institución.
    // Son de ayuda: si no hay señal (o el rol no tiene el permiso) simplemente no se muestran.
    setIdentityStatus(null);
    setRepresamo(null);
    setActiveSummary(null);
    // Al cambiar de cliente se quita (al modificar, el cliente no cambia).
    if (!editLoanId) setRenewsLoanId(null);
    getIdentityStatus(session.token, customer.id).then((r) => setIdentityStatus(r?.data || null)).catch(() => {});
    setInfoStatus(null);
    getCustomerInfoUpdate(session.token, customer.id).then((r) => setInfoStatus(r?.data || null)).catch(() => {});
    getReprestamoEligibility(session.token, customer.id).then((r) => setRepresamo(r?.data || null)).catch(() => {});
    getCustomerActiveLoans(session.token, customer.id).then((r) => setActiveSummary(r || null)).catch(() => {});
  }, [customer?.id, session.token]);

  // Saldo de hoy del crédito a descontar.
  useEffect(() => {
    if (!renewsLoanId || !renewalAllowed) {
      setRenewalQuote({ loading: false, data: null, error: "", offline: false });
      return undefined;
    }
    let alive = true;
    setRenewalQuote({ loading: true, data: null, error: "", offline: false });
    getRenewalQuote(session.token, renewsLoanId, editLoanId)
      .then((r) => alive && setRenewalQuote({ loading: false, data: r?.data || null, error: "", offline: false }))
      .catch((e) => alive && setRenewalQuote({
        loading: false,
        data: null,
        offline: isNetworkError(e),
        error: e?.message || "No se pudo calcular el saldo del crédito.",
      }));
    return () => { alive = false; };
  }, [renewsLoanId, renewalAllowed, session.token, editLoanId]);

  // Cliente nuevo pendiente de aprobación: la evaluación financiera es obligatoria y se digita
  // en su pantalla; al volver aquí se vuelve a consultar (también la copia guardada sin señal).
  const perms = session?.permissions || [];
  const canEvaluate = perms.includes("clientes.evaluacion.insertar");
  const canSeeEvaluation = canEvaluate || perms.includes("clientes.evaluacion.ver");
  const isProspectCustomer = Number(customer?.is_prospect) === 1;
  const isProspect = isProspectCustomer && canSeeEvaluation;
  // El servidor devuelve la evaluación vigente tal cual (o null), sin envolverla en { data }.
  // Devuelve la evaluación encontrada (o null); si falla la consulta, deja lo que ya había.
  const refreshEvaluation = useCallback(async () => {
    if (!canSeeEvaluation || !customer?.id || isLocalCustomerId(customer.id)) return null;
    try {
      const r = await getCurrentEvaluation(session.token, customer.id);
      const ev = r?.id ? r : null;
      setEvaluation(ev);
      return ev;
    } catch {
      return null;
    }
  }, [canSeeEvaluation, customer?.id, session.token]);
  useFocusEffect(
    useCallback(() => {
      refreshEvaluation();
      // Al volver de «Actualizar cliente» se quita la traba sin salir de la solicitud.
      if (customer?.id && !isLocalCustomerId(customer.id)) {
        getCustomerInfoUpdate(session.token, customer.id).then((r) => setInfoStatus(r?.data || null)).catch(() => {});
      }
    }, [refreshEvaluation, customer?.id, session.token]),
  );

  // Prellena los catálogos complementarios con la fila "por defecto" del
  // tenant, igual que la web — el usuario puede cambiarlos con el picker.
  useEffect(() => {
    if (!loanCatalogs || Object.keys(loanCatalogs).length === 0) return;
    setExtra((prev) => {
      const next = { ...prev };
      COMPLEMENTARY_FIELDS.forEach(({ key, catalogKey }) => {
        if (key === "id_destino_credito") return; // se prellena desde el cliente, ver pickCustomer
        if (next[key] != null) return;
        const rows = loanCatalogs[catalogKey] || [];
        const def = rows.find(isDefaultRow);
        if (def) next[key] = def.id;
      });
      return next;
    });
  }, [loanCatalogs]);

  const onSearchChange = async (text) => {
    setQuery(text);
    setError("");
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
        // Sin señal: se busca dentro de la cartera guardada en el teléfono.
        const found = await searchCachedCustomers(session.user.id, text.trim());
        setResults(found);
        setError(
          found.length
            ? "Sin conexión: se busca solo en la cartera guardada en el teléfono."
            : "Sin conexión y no hay coincidencias en la cartera guardada en el teléfono.",
        );
      } else {
        setError(e?.message ?? "Error buscando clientes");
      }
    } finally {
      setSearching(false);
    }
  };

  const pickCustomer = (c) => {
    // Al cambiar de cliente (volver al paso 0 y elegir otro) las garantías elegidas del anterior no deben quedar:
    // el servidor respondía «Una o más garantías seleccionadas no existen» (Credilix #8223, 2026-11-26).
    if (customer && String(customer.id) !== String(c?.id)) {
      setSelectedGuaranteeIds([]);
      setSelectedGuarantors([]);
      seenGuaranteeIds.current = new Set();
      setGuarantees([]);
    }
    setCustomer(c);
    setError("");
    setStep(1);
    if (c.conami_id_actividad_economica) {
      setExtra((prev) => ({ ...prev, id_destino_credito: c.conami_id_actividad_economica }));
    }
  };

  // Cliente que llega ya elegido (recién creado, o desde su ficha): se salta la búsqueda.
  const presetCustomer = route?.params?.customer;
  useEffect(() => {
    if (!presetCustomer?.id) return;
    // Si la pantalla quedó con otra solicitud ya hecha o con otro cliente, se empieza limpio.
    if (result || (customer && customer.id !== presetCustomer.id)) reset();
    pickCustomer(presetCustomer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetCustomer?.id]);

  // Solicitud que viene de la hoja «Solicitud de crédito nuevo» (o del simulador con la pantalla ya abierta): monto, plazo,
  // frecuencia y tasa ya puestos. Va después del efecto del cliente, que limpia el formulario si cambia.
  useEffect(() => {
    if (!sim || editLoanId) return;
    if (sim.amount) setAmount(formatAmountInput(String(sim.amount)));
    if (sim.term) setTerm(String(sim.term));
    if (sim.frequencyId) setFrequencyId(sim.frequencyId);
    if (sim.interestRate) setInterestRate(String(sim.interestRate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim]);

  const reset = () => {
    setStep(0);
    setQuery("");
    setResults([]);
    setCustomer(null);
    setAmount("");
    setTerm("");
    setFrequencyId(null);
    setRequestDate(todayISO());
    setDueDate(todayISO());
    setInterestRate("");
    setDefaultedRate("");
    setFee("");
    setInsurance("");
    setInsuranceChoice("");
    setInsuranceMode("");
    setBeneficiaryName("");
    setBeneficiaryRelationship("");
    setOtherCharges("");
    setDeduction("");
    setFeeMode(CHARGE_MODES.AMOUNT);
    setFeePct("");
    setOtherMode(CHARGE_MODES.AMOUNT);
    setOtherPct("");
    setDeductionMode(CHARGE_MODES.AMOUNT);
    setDeductionPct("");
    setPromoterId(null);
    setVendorId(null);
    setExtra({});
    setShowExtra(false);
    setSelectedGuaranteeIds([]);
    setSelectedGuarantors([]);
    setSavedGuarantors([]);
    seenGuaranteeIds.current = new Set();
    setGuarantees([]);
    setNewPhotos([]);
    setGuaranteePhotos({});
    setChecklist([]);
    setShowAddGuarantee(false);
    setNewArticle(""); setNewSeries(""); setNewBrand(""); setNewValue(""); setNewExtra({});
    setEvaluation(null);
    setResult(null);
    setError("");
  };

  const selectedFrequency = frecuencies.find((f) => String(f.id) === String(frequencyId));
  const selectedPromoter = promoters.find((p) => String(p.id) === String(promoterId));
  const availableGuarantees = guarantees.filter((g) => !g.is_committed);

  // Por omisión se seleccionan todas las garantías disponibles del cliente (también las que se agreguen
  // después). Solo se auto-seleccionan las que aparecen por primera vez: lo que el usuario desmarque se respeta.
  const seenGuaranteeIds = useRef(new Set());
  useEffect(() => {
    const fresh = guarantees.filter((g) => !seenGuaranteeIds.current.has(g.id));
    if (!fresh.length) return;
    fresh.forEach((g) => seenGuaranteeIds.current.add(g.id));
    const pick = fresh.filter((g) => !g.is_committed).map((g) => g.id);
    if (pick.length) setSelectedGuaranteeIds((prev) => [...new Set([...prev, ...pick])]);
  }, [guarantees]);

  // Sin ninguna garantía seleccionada se pide confirmación antes de seguir.
  const continueFromGuarantees = () => {
    if (guarantorRequired && guarantorsNow.length === 0) {
      setError("Esta empresa exige al menos un fiador en el crédito.");
      return;
    }
    // Datos adicionales de la sección "Garantías y documentos": los obligatorios deben estar llenos.
    const guaranteeFields = fieldsInSection(customFields, "guarantees");
    const customProblem = firstCustomFieldError(guaranteeFields, customValues);
    if (customProblem) {
      setCustomErrors((prev) => ({ ...prev, ...validateCustomFieldValues(guaranteeFields, customValues) }));
      setError(customProblem);
      return;
    }
    setError("");
    if (selectedGuaranteeIds.length === 0 && customer?.id && !isLocalCustomerId(customer.id)) {
      confirmAction(
        "Sin garantías",
        availableGuarantees.length
          ? "No seleccionó ninguna de las garantías del cliente. ¿Desea continuar la solicitud sin garantías?"
          : "El cliente no tiene garantías registradas. ¿Desea continuar la solicitud sin garantías?",
        () => setStep(3),
        { confirmText: "Continuar sin garantías" },
      );
      return;
    }
    setStep(3);
  };

  const toggleGuarantee = (id) => {
    setSelectedGuaranteeIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const canEditCustomer = session?.permissions?.includes("clientes.editar");
  const canPhotoGuarantee = session?.permissions?.includes("garantias.insertar");
  const canUploadDocs = session?.permissions?.includes("clientes.documentos.subir");

  const saveGuarantee = async () => {
    try {
      setSavingGuarantee(true);
      setError("");
      const fullCustomerRes = await getCustomer(session.token, customer.id);
      const fullCustomer = fullCustomerRes?.data?.customer;
      const existingPayload = guarantees.map((g) => ({
        id: g.id, article: g.article, series: g.series, brand: g.brand, value: g.value,
      }));
      const newPayload = {
        article: newArticle.trim() || null,
        series: newSeries.trim() || null,
        brand: newBrand.trim() || null,
        value: toNumber(newValue) || null,
        ...guaranteeExtraPayload(newExtra),
      };
      await saveCustomerGuarantees(session.token, customer.id, fullCustomer, [...existingPayload, newPayload]);
      const rows = await getCustomerGuarantees(session.token, customer.id);

      // Las fotos se suben a la garantía recién creada (la que no estaba antes).
      // La garantía ya quedó guardada: si una foto falla NO se vuelve a crear; se
      // avisa y se puede subir desde su tarjeta con "Agregar foto".
      let photoProblem = "";
      if (newPhotos.length && canPhotoGuarantee) {
        const knownIds = new Set(guarantees.map((g) => g.id));
        const created = (Array.isArray(rows) ? rows : []).filter((g) => !knownIds.has(g.id)).sort((a, b) => b.id - a.id)[0];
        if (!created) {
          photoProblem = "La garantía se guardó, pero no se encontró para subirle las fotos. Agregalas desde su tarjeta.";
        } else {
          for (const file of newPhotos) {
            const outcome = await uploadOrQueueGuaranteePhoto(created.id, file);
            if (!outcome) {
              photoProblem = "La garantía se guardó, pero una foto no se pudo subir. Agregala desde la tarjeta de la garantía.";
              break;
            }
          }
          refreshGuaranteePhotos(created.id);
        }
      }

      setGuarantees(asOwn(rows || []));
      setNewArticle(""); setNewSeries(""); setNewBrand(""); setNewValue(""); setNewExtra({});
      setNewPhotos([]);
      setShowAddGuarantee(false);
      if (photoProblem) setError(photoProblem);
    } catch (e) {
      setError(
        isNetworkError(e)
          ? "Sin conexión: una garantía nueva se puede agregar cuando haya señal. Por ahora puede elegir las que ya tiene el cliente."
          : e?.message ?? "No se pudo agregar la garantía",
      );
    } finally {
      setSavingGuarantee(false);
    }
  };

  const addGuarantee = () => {
    if (!newArticle.trim() && !newBrand.trim() && !toNumber(newValue)) {
      setError("Ingresá al menos el artículo o el valor de la garantía");
      return;
    }
    confirmAction(
      "Agregar garantía",
      `¿Guardar "${newArticle.trim() || newBrand.trim() || "esta garantía"}" en el expediente del cliente?`,
      saveGuarantee,
    );
  };

  // Fotos ya subidas de las garantías (miniaturas en la lista). Necesita garantias.ver.
  const canSeeGuaranteePhotos = session?.permissions?.includes("garantias.ver");
  const refreshGuaranteePhotos = async (guaranteeId) => {
    if (!canSeeGuaranteePhotos) return;
    try {
      const r = await listGuaranteePhotos(session.token, guaranteeId);
      setGuaranteePhotos((prev) => ({ ...prev, [guaranteeId]: r?.data || [] }));
    } catch {
      // las miniaturas son un extra: si no cargan, la lista sigue funcionando
    }
  };

  useEffect(() => {
    if (!canSeeGuaranteePhotos || guarantees.length === 0) {
      setGuaranteePhotos({});
      return;
    }
    let alive = true;
    Promise.all(
      guarantees.map((g) =>
        listGuaranteePhotos(session.token, g.id)
          .then((r) => [g.id, r?.data || []])
          .catch(() => [g.id, []]),
      ),
    ).then((entries) => {
      if (alive) setGuaranteePhotos(Object.fromEntries(entries));
    });
    return () => {
      alive = false;
    };
  }, [guarantees, canSeeGuaranteePhotos, session.token]);

  // Cuota estimada: se recalcula (con una pausa al escribir) cada vez que cambian
  // los datos del crédito. Pide creditos.amortizacion.ver; sin ese permiso, o si
  // el cálculo falla, simplemente no se muestra y la solicitud sigue igual.
  const canQuote = session?.permissions?.includes("creditos.amortizacion.ver");
  const [quote, setQuote] = useState(null); // { loading, summary, error }
  const quoteTag = selectedFrequency?.tag;

  // Producto financiero (igual que la web): elegirlo prellena sus condiciones, fija tipo de crédito/agrupación/moneda
  // y limita monto, plazo, tasa y frecuencia. Si la empresa no tiene productos activos, nada de esto aparece.
  const productsEnabled = products.some((p) => p.status === "ACTIVE");
  const availableProducts = availableProductsFor(products, branchId, productId);
  const selectedProduct = products.find((p) => String(p.id) === String(productId)) || null;
  // Flat: el tipo del producto si lo fija; si no, el de la empresa (sesión).
  const loanIsFlat = selectedProduct?.interest_type_id
    ? Number(selectedProduct.interest_type_id) === 2
    : String(session?.tenant?.interest_type || "").toUpperCase() === "FLAT";
  const prorationAvailable =
    String(policies.quincenal_primera_cuota_proporcional ?? "").trim().toLowerCase() === "true" && quoteTag === "Q" && loanIsFlat;
  // Fiadores: el producto puede fijar su propia exigencia; si no, rige la política de la empresa (OPCIONAL por omisión).
  // NO_APLICA = la empresa no usa fiadores: no se muestra nada. Sin poder leer las políticas tampoco se muestra.
  const guarantorMode = String(selectedProduct?.guarantor_requirement_mode || policies.guarantor_requirement_mode || "OPCIONAL").trim().toUpperCase();
  const guarantorsEnabled = policiesLoaded && guarantorMode !== "NO_APLICA";
  const guarantorRequired = guarantorsEnabled && guarantorMode === "OBLIGATORIO";
  // Interruptor por empresa de cada cargo que se captura al solicitar un crédito
  // (fee_enabled / other_charges_enabled / deduction_enabled, políticas de
  // crédito; por omisión encendido = no cambia a tenants existentes). Apagado =
  // el campo se oculta y su valor -monto y %- se fuerza a 0/null en la cotización
  // y en el payload; el backend también lo valida (no basta con ocultarlo). El
  // seguro queda fuera: tiene su propio flujo.
  const chargeEnabled = (key) => String(policies[`${key}_enabled`] ?? "true").trim().toLowerCase() !== "false";
  const feeEnabled = chargeEnabled("fee");
  const otherChargesEnabled = chargeEnabled("other_charges");
  const deductionEnabled = chargeEnabled("deduction");
  // Valores efectivos: un cargo apagado no cuenta (ni en montos ni en %).
  const effFee = feeEnabled ? toNumber(fee) || 0 : 0;
  const effOtherCharges = otherChargesEnabled ? toNumber(otherCharges) || 0 : 0;
  const effDeduction = deductionEnabled ? toNumber(deduction) || 0 : 0;
  const guarantorsNow = editLoanId ? savedGuarantors : selectedGuarantors;
  const guarantorOptions = guarantorCandidates.filter((c) => !customer || String(c.id) !== String(customer.id));

  const reloadSavedGuarantors = async () => {
    const rows = await getLoanGuarantors(session.token, editLoanId);
    setSavedGuarantors(guarantorRows(rows));
  };
  const addGuarantor = async (c) => {
    if (!editLoanId) {
      setSelectedGuarantors((prev) => (prev.some((g) => String(g.id) === String(c.id)) ? prev : [...prev, { id: c.id, label: c.customer_name }]));
      return;
    }
    try {
      setGuarantorBusy(true);
      setError("");
      await addLoanGuarantor(session.token, editLoanId, c.id);
      await reloadSavedGuarantors();
    } catch (e) {
      setError(e?.message || "No se pudo vincular el fiador.");
    } finally {
      setGuarantorBusy(false);
    }
  };
  const removeGuarantor = (g) => {
    if (!editLoanId) {
      setSelectedGuarantors((prev) => prev.filter((x) => String(x.id) !== String(g.id)));
      return;
    }
    confirmAction("Quitar fiador", `¿Quitar a ${g.label} de esta solicitud?`, async () => {
      try {
        setGuarantorBusy(true);
        setError("");
        await removeLoanGuarantor(session.token, g.rowId);
        await reloadSavedGuarantors();
      } catch (e) {
        setError(e?.message || "No se pudo quitar el fiador.");
      } finally {
        setGuarantorBusy(false);
      }
    }, { confirmText: "Quitar", destructive: true });
  };

  const lockedKeys = Object.keys(lockedValues(selectedProduct));
  // El límite propio del producto reemplaza al de la política general, salvo en una empresa normada (ahí rigen ambos).
  const productOverrides = (field) =>
    Boolean(selectedProduct) && !productsRegulated && selectedProduct[field] !== null && selectedProduct[field] !== undefined;

  const chooseProduct = (id) => {
    setProductId(id || null);
    const product = products.find((p) => String(p.id) === String(id)) || null;
    if (!product) return;
    const pre = productPrefill(product, { amount: toNumber(amount) || null, term: term || null });
    if (pre.interestRate !== undefined) setInterestRate(sim?.fromSheet && sim?.interestRate ? String(sim.interestRate) : pre.interestRate);
    if (pre.defaultedRate !== undefined) setDefaultedRate(pre.defaultedRate);
    if (pre.term !== undefined) setTerm(pre.term);
    if (pre.amount !== undefined) setAmount(formatAmountInput(pre.amount));
    // No normada: el producto solo sugiere; no se fuerza la frecuencia.
    const allowed = frequenciesOf(product);
    if (productsRegulated && allowed.length && !allowed.includes(String(selectedFrequency?.tag || "").toUpperCase())) {
      const f = frecuencies.find((x) => String(x.tag).toUpperCase() === allowed[0]);
      if (f) setFrequencyId(f.id);
    }
  };

  // Si solo hay un producto disponible en la sucursal, se preselecciona.
  useEffect(() => {
    if (editLoanId || productId) return;
    const offered = availableProductsFor(products, branchId, null);
    if (offered.length === 1) chooseProduct(offered[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, branchId, editLoanId, frecuencies.length]);

  // Seguro del crédito (igual que la web): lo propone el producto; se puede cambiar por otro activo o quitar (salvo
  // que el producto lo exija) y la prima se cobra en las cuotas o descontada al desembolsar.
  const insuranceEnabled = insuranceOptions.enabled;
  const insuranceRequired = insuranceEnabled && Number(selectedProduct?.insurance_required) === 1;
  const effectiveInsuranceId = !insuranceEnabled
    ? selectedProduct?.insurance_product_id || null
    : insuranceChoice === "none"
      ? null
      : insuranceChoice || selectedProduct?.insurance_product_id || null;
  const selectedInsurance = !effectiveInsuranceId
    ? null
    : insuranceOptions.data.find((o) => String(o.id) === String(effectiveInsuranceId)) ||
      (String(selectedProduct?.insurance_product_id) === String(effectiveInsuranceId)
        ? {
            id: selectedProduct.insurance_product_id,
            name: selectedProduct.insurance_product_name,
            premium_type: selectedProduct.insurance_premium_type,
            premium_value: selectedProduct.insurance_premium_value,
          }
        : null);
  const insuranceChargeMode = insuranceEnabled
    ? insuranceMode || selectedProduct?.insurance_charge_mode || "CUOTAS"
    : "CUOTAS";
  // Prima que se resta del neto al desembolsar (las cuotas no llevan seguro).
  const insuranceUpfront = insuranceEnabled && effectiveInsuranceId && insuranceChargeMode === "DESEMBOLSO" ? toNumber(insurance) || 0 : 0;
  // Monto − deducción − seguro descontado: con esto se cancela el crédito a descontar.
  const renewalNet = (toNumber(amount) || 0) - effDeduction - insuranceUpfront;
  const renewalPayoff = renewsLoanId && renewalQuote.data?.can_renew ? Number(renewalQuote.data.payoff_today || 0) : 0;
  const insurancePremiumLabel = (o) =>
    o.premium_type === "PORCENTAJE_MONTO" ? `${Number(o.premium_value || 0)} % del monto` : `${money(Number(o.premium_value || 0))} fijo`;
  const chooseInsurance = (id) => {
    const value = id ? String(id) : "";
    setInsuranceChoice(value);
    if (value === "none") {
      setInsurance("");
      setBeneficiaryName("");
      setBeneficiaryRelationship("");
    }
  };

  // Comisión, otros cargos y seguro que fija el producto (se recalculan con el monto).
  useEffect(() => {
    const amt = toNumber(amount);
    if (selectedProduct) {
      // Si el producto fija un %, el cargo queda en modo % (el monto se calcula abajo y el servidor guarda el %).
      if (chargeFromProduct(selectedProduct, "fee", amt) !== null) {
        setFeeMode(CHARGE_MODES.PERCENT);
        setFeePct(String(Number(selectedProduct.fee_percentage)));
      }
      if (chargeFromProduct(selectedProduct, "other", amt) !== null) {
        setOtherMode(CHARGE_MODES.PERCENT);
        setOtherPct(String(Number(selectedProduct.other_charges_percentage)));
      }
    }
    // Prima del seguro escogido (o del producto, si la empresa aún no escoge seguro).
    const premium = insuranceEnabled
      ? selectedInsurance
        ? insurancePremium(
            {
              insurance_product_id: selectedInsurance.id,
              insurance_premium_type: selectedInsurance.premium_type,
              insurance_premium_value: selectedInsurance.premium_value,
            },
            amt,
          )
        : null
      : insurancePremium(selectedProduct, amt);
    if (premium !== null) setInsurance(formatAmountInput(premium.toFixed(2)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProduct, amount, insuranceEnabled, selectedInsurance?.id, selectedInsurance?.premium_value]);

  // En modo % el monto del cargo sale del % y del monto del crédito (también cuando el monto cambia).
  useEffect(() => {
    const base = toNumber(amount);
    const asText = (pct) => {
      const v = amountFromPercent(base, pct);
      return v > 0 ? formatAmountInput(v.toFixed(2)) : "";
    };
    if (feeMode === CHARGE_MODES.PERCENT) setFee(asText(feePct));
    if (otherMode === CHARGE_MODES.PERCENT) setOtherCharges(asText(otherPct));
    if (deductionMode === CHARGE_MODES.PERCENT) setDeduction(asText(deductionPct));
  }, [amount, feeMode, feePct, otherMode, otherPct, deductionMode, deductionPct]);

  // Cuota estimada (ver canQuote arriba): va después del seguro porque depende de su forma de cobro.
  useEffect(() => {
    if (!canQuote) return undefined;
    const amt = toNumber(amount);
    const months = Number(term);
    const rate = Number(String(interestRate).replace(",", "."));
    const rateOk = rate > 0 || (rate === 0 && canZeroRate && String(interestRate ?? "").trim() !== "");
    if (!(amt > 0) || !(months > 0) || !rateOk || !quoteTag || !branchId) {
      setQuote(null);
      return undefined;
    }
    let alive = true;
    setQuote((q) => ({ loading: true, summary: q?.summary || null }));
    const timer = setTimeout(() => {
      simulateLoan(session.token, {
        amount: amt,
        interest_rate: rate,
        term: months,
        requestDate,
        fee: effFee,
        // Descontado al desembolsar: las cuotas no llevan seguro.
        insurance: insuranceUpfront > 0 ? 0 : toNumber(insurance),
        other_charges: effOtherCharges,
        frequency_id: quoteTag,
        branch_id: branchId,
        ...(productId ? { product_id: productId } : {}),
        ...(!firstPaymentAuto && firstPaymentDate && quoteTag !== "V" ? { first_payment_date: firstPaymentDate } : {}),
        ...(prorationAvailable ? { prorate_first_installment: prorateFirst } : {}),
      })
        .then((table) => {
          if (!alive) return;
          const summary = summarizeSchedule(table);
          setQuote({ loading: false, summary, table });
          const first = summary?.rows?.[0]?.paymentDate;
          if (firstPaymentAuto && first) setFirstPaymentDate(String(first).slice(0, 10));
        })
        .catch((e) => {
          if (alive) setQuote({ loading: false, summary: null, error: true, offline: isNetworkError(e) });
        });
    }, 600);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [canQuote, canZeroRate, amount, term, interestRate, quoteTag, branchId, requestDate, effFee, insurance, insuranceUpfront, effOtherCharges, productId, session.token, firstPaymentAuto, firstPaymentAuto ? "" : firstPaymentDate, prorationAvailable, prorateFirst]);

  // Tipo de crédito, agrupación y moneda que fija el producto: no se pueden cambiar.
  useEffect(() => {
    const locked = lockedValues(selectedProduct);
    const keys = Object.keys(locked);
    if (!keys.length) return;
    setExtra((prev) => (keys.every((k) => String(prev[k]) === String(locked[k])) ? prev : { ...prev, ...locked }));
  }, [selectedProduct, loanCatalogs]);

  // Sube una foto a la garantía; sin señal la deja en la cola para enviarla sola
  // después. Devuelve "ok", "queued" o null si falló (el error queda en pantalla).
  const uploadOrQueueGuaranteePhoto = async (guaranteeId, file) => {
    try {
      await uploadGuaranteePhoto(session.token, guaranteeId, file);
      return "ok";
    } catch (e) {
      if (isNetworkError(e)) {
        try {
          const stableUri = await persistLocalFile(file.uri, file.name);
          await enqueue({
            type: "GUARANTEE_PHOTO",
            label: `Foto de garantía #${guaranteeId}`,
            payload: { guaranteeId, file: { ...file, uri: stableUri } },
          });
          refreshPendingCount();
          Alert.alert("Sin conexión", "La foto se guardó en el equipo y se subirá sola cuando vuelva la señal.");
          return "queued";
        } catch (queueErr) {
          setError(queueErr?.message ?? "No se pudo guardar la foto para enviarla después");
          return null;
        }
      }
      setError(e?.message ?? "No se pudo subir la foto de la garantía");
      return null;
    }
  };

  const captureGuaranteePhoto = async (guaranteeId) => {
    let file;
    try {
      file = await pickImage();
    } catch (e) {
      setError(e?.message ?? "No se pudo abrir la cámara/galería");
      return;
    }
    if (!file) return;

    setUploadingGuaranteeId(guaranteeId);
    setError("");
    try {
      const outcome = await uploadOrQueueGuaranteePhoto(guaranteeId, file);
      if (outcome === "ok") await refreshGuaranteePhotos(guaranteeId);
    } finally {
      setUploadingGuaranteeId(null);
    }
  };

  // Fotos de la garantía que se está creando.
  const addNewPhoto = async () => {
    try {
      const file = await pickImage();
      if (file) setNewPhotos((list) => (list.length < MAX_NEW_PHOTOS ? [...list, file] : list));
    } catch (e) {
      setError(e?.message ?? "No se pudo abrir la cámara/galería");
    }
  };
  const replaceNewPhoto = async (index) => {
    try {
      const file = await pickImage();
      if (file) setNewPhotos((list) => list.map((f, i) => (i === index ? file : f)));
    } catch (e) {
      setError(e?.message ?? "No se pudo abrir la cámara/galería");
    }
  };
  const removeNewPhoto = (index) => setNewPhotos((list) => list.filter((_, i) => i !== index));

  const captureDocument = async (item) => {
    let file;
    try {
      file = await pickImage();
    } catch (e) {
      setError(e?.message ?? "No se pudo abrir la cámara/galería");
      return;
    }
    if (!file) return;

    setUploadingCode(item.code);
    setError("");
    try {
      await uploadCustomerDocument(session.token, customer.id, file, {
        docType: "OTRO",
        docName: item.title,
        relatedItemCode: item.code,
      });
      const rows = await getCustomerChecklist(session.token, customer.id);
      setChecklist(Array.isArray(rows) ? rows : []);
    } catch (e) {
      if (isNetworkError(e)) {
        try {
          const stableUri = await persistLocalFile(file.uri, file.name);
          await enqueue({
            type: "CUSTOMER_DOCUMENT",
            label: `Documento: ${item.title}`,
            payload: {
              customerId: customer.id,
              file: { ...file, uri: stableUri },
              options: { docType: "OTRO", docName: item.title, relatedItemCode: item.code },
            },
          });
          refreshPendingCount();
          Alert.alert("Sin conexión", "El documento se guardó en el equipo y se subirá solo cuando vuelva la señal.");
        } catch (queueErr) {
          setError(queueErr?.message ?? "No se pudo guardar el documento para enviarlo después");
        }
      } else {
        setError(e?.message ?? "No se pudo subir el documento");
      }
    } finally {
      setUploadingCode(null);
    }
  };

  // getPolicy(key) === undefined cuando la política no está configurada
  // en el tenant — en ese caso el límite correspondiente simplemente no
  // se exige (mismo criterio que la web, useLoanForm.js::getPolicy).
  const getPolicy = (key) => policies[key];

  const validateStep1 = (freshEvaluation = null) => {
    const amt = toNumber(amount);
    const trm = Number(term);
    if (isProspect && !evaluation?.id && !freshEvaluation?.id) return "Falta digitar la evaluación financiera del cliente: es obligatoria para este cliente nuevo.";
    if (isIdentityFrozen(identityStatus)) return "La cédula del cliente está vencida y, por política de crédito, la solicitud está congelada. Actualice la fecha de vencimiento en su ficha.";
    if (!editLoanId && isInfoUpdateBlocked(infoStatus)) return `El expediente del cliente está vencido. ${BLOCKED_MESSAGE}`;
    if (!branchId) return "Seleccione una sucursal";
    if (productsEnabled && !productId) return "Seleccione el producto financiero";
    const productProblem = productViolationsMessage(selectedProduct, {
      branch_id: branchId,
      amount: amt || null,
      term: trm || null,
      interest_rate: String(interestRate ?? "").trim() === "" ? null : Number(interestRate),
      defaulted_rate: String(defaultedRate ?? "").trim() === "" ? null : Number(defaultedRate),
      frequency_id: selectedFrequency?.tag || null,
    }, productsRegulated);
    if (productProblem) return productProblem;
    if (!amt || amt <= 0) return "Ingrese un monto válido";
    if (!trm || trm <= 0) return "Ingrese un plazo válido";
    if (frecuencies.length > 0 && !frequencyId) return "Seleccione la frecuencia de pago";
    // Gestor obligatorio (JELDER 2026-11-17): sin gestor el crédito no aparece en la
    // cartera de ninguna ruta. El servidor también lo exige.
    if (collectors.length > 0 && !vendorId) return "Seleccione el gestor del crédito (la ruta que lo va a cobrar).";
    if (String(interestRate ?? "").trim() === "" || Number.isNaN(Number(interestRate))) return "Ingrese la tasa de interés";
    if (Number(interestRate) < 0) return "La tasa de interés no puede ser negativa";
    if (Number(interestRate) === 0 && !canZeroRate) {
      return "Un crédito sin interés (tasa 0%) requiere el permiso «Registrar crédito sin interés».";
    }
    if (selectedFrequency?.tag === "V" && !dueDate) return "Ingrese la fecha de vencimiento";
    if (insuranceRequired && !effectiveInsuranceId) return "El producto exige seguro: escoja el seguro del crédito.";
    if (insuranceUpfront > 0 && effDeduction + insuranceUpfront >= amt) {
      return "La deducción más el seguro descontado no pueden ser mayores o iguales al monto.";
    }
    const renewalError = renewalAllowed ? renewalProblem({ renewsLoanId, quote: renewalQuote, net: renewalNet }) : null;
    if (renewalError) return renewalError;

    // Políticas de crédito (igual que la web, useLoanForm.js::validateForm)
    if (getPolicy("max_amount") && amt > Number(getPolicy("max_amount"))) {
      return `El monto excede el máximo permitido: ${localSymbol()}${getPolicy("max_amount")}`;
    }
    if (getPolicy("min_amount") && amt < Number(getPolicy("min_amount"))) {
      return `El monto es menor al mínimo permitido: ${localSymbol()}${getPolicy("min_amount")}`;
    }
    if (!productOverrides("max_term_months") && getPolicy("max_term_months") && trm > Number(getPolicy("max_term_months"))) {
      return `El plazo excede el máximo permitido: ${getPolicy("max_term_months")} meses`;
    }
    if (!productOverrides("min_term_months") && getPolicy("min_term_months") && trm < Number(getPolicy("min_term_months"))) {
      return `El plazo es menor al mínimo permitido: ${getPolicy("min_term_months")} meses`;
    }
    if (!productOverrides("max_interest_rate") && getPolicy("max_interest_rate") && Number(interestRate) * 12 > Number(getPolicy("max_interest_rate"))) {
      return `La tasa anual excede lo permitido: ${getPolicy("max_interest_rate")}%`;
    }
    if (getPolicy("min_interest_rate") && Number(interestRate) < Number(getPolicy("min_interest_rate"))) {
      return `La tasa de interés es menor al mínimo permitido: ${getPolicy("min_interest_rate")}%`;
    }
    if (defaultedRate && getPolicy("max_defaulted_rate") && Number(defaultedRate) > Number(getPolicy("max_defaulted_rate"))) {
      return `La tasa de mora excede el máximo permitido: ${getPolicy("max_defaulted_rate")}%`;
    }
    if (defaultedRate && getPolicy("max_late_interest_rate") && Number(defaultedRate) > Number(interestRate) / 4) {
      return "La tasa de mora excede el máximo permitido";
    }
    // Datos adicionales (campos personalizados de la empresa) de esta sección.
    const conditionFields = fieldsInSection(customFields, "conditions");
    const customProblem = firstCustomFieldError(conditionFields, customValues);
    setCustomErrors((prev) => ({ ...prev, ...validateCustomFieldValues(conditionFields, customValues) }));
    if (customProblem) return customProblem;
    return "";
  };

  // Cobertura mínima de garantía — solo se puede evaluar después del
  // paso de Garantías (paso 2), por eso vive aparte de validateStep1.
  const validateCollateralCoverage = () => {
    const minCoverage = getPolicy("min_collateral_coverage");
    if (!minCoverage) return "";
    const selectedValue = guarantees
      .filter((g) => selectedGuaranteeIds.includes(g.id))
      .reduce((sum, g) => sum + Number(g.available_value ?? g.value ?? 0), 0);
    if (selectedValue <= 0) return "";
    const coveragePct = (selectedValue / toNumber(amount)) * 100;
    if (coveragePct < Number(minCoverage)) {
      return `Las garantías seleccionadas no cubren el ${minCoverage}% mínimo requerido del monto del crédito`;
    }
    return "";
  };

  // Referencia única de esta solicitud: se genera una vez y se reutiliza en cada reintento (también el
  // que hace la cola sin señal), así el servidor no crea dos créditos si la primera respuesta se perdió.
  const clientRefRef = useRef(null);

  const submitLoanRequest = async () => {
    if (!clientRefRef.current) {
      clientRefRef.current = `loan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    }
    const payload = {
      client_reference_id: clientRefRef.current,
      customer_id: customer.id,
      customer_identification: customer.identification,
      requestDate,
      source: "MOBILE",
      vendor_id: vendorId || null,
      promoter_id: promoterId || null,
      amount: toNumber(amount),
      // Cargo deshabilitado por política de la empresa: se fuerza a 0 (y su %
      // a null) para que no viaje un valor viejo; el servidor también lo rechaza.
      fee: effFee,
      deduction: effDeduction,
      // % capturado (null = monto fijo): el servidor lo guarda y recalcula el cargo si el aprobador baja el monto.
      fee_percentage: feeEnabled ? percentForPayload(feeMode, feePct) : null,
      other_charges_percentage: otherChargesEnabled ? percentForPayload(otherMode, otherPct) : null,
      deduction_percentage: deductionEnabled ? percentForPayload(deductionMode, deductionPct) : null,
      term: Number(term),
      due_date: selectedFrequency?.tag === "V" ? dueDate : null,
      first_payment_date: !firstPaymentAuto && firstPaymentDate && selectedFrequency?.tag !== "V" ? firstPaymentDate : null,
      prorate_first_installment: prorationAvailable ? prorateFirst : null,
      interest_type_id: 1,
      interest_type_name: "compound",
      interest_rate: interestRate ? Number(interestRate) : 0,
      defaulted_rate: defaultedRate ? Number(defaultedRate) : 0,
      insurance: toNumber(insurance) || 0,
      other_charges: effOtherCharges,
      frequency_id: selectedFrequency?.tag || null,
      branch_id: branchId,
      credit_evaluation_id: evaluation?.id || null,
      id_periodo_cobro_interes: selectedFrequency?.id || null,
      id_periodo_cobro_principal: selectedFrequency?.id || null,
      id_oficina: branchId,
      id_analista: selectedPromoter?.identification || null,
      id_garantia: selectedGuaranteeIds.length > 0 ? "1" : "0",
      id_situacion_credito: 1,
      id_estado_credito: 1,
      // Solo las que el cliente tiene hoy (lista cargada del servidor): una garantía borrada o de otro cliente no se manda.
      guarantee_ids: selectedGuaranteeIds.filter((id) => guarantees.some((g) => String(g.id) === String(id))),
      // Fiadores de la solicitud nueva (al modificar se vinculan aparte, al elegirlos).
      ...(guarantorsEnabled && !editLoanId && selectedGuarantors.length ? { guarantor_customer_ids: selectedGuarantors.map((g) => Number(g.id)) } : {}),
      ...(productId ? { product_id: productId } : {}),
      // Al modificar se manda siempre (null = quitar el descuento).
      ...(renewalAllowed && (renewsLoanId || editLoanId) ? { renews_loan_id: renewsLoanId ? Number(renewsLoanId) : null } : {}),
      // Seguro escogido y su forma de cobro (el servidor reparte la prima). Sin la función no se manda nada.
      ...(insuranceEnabled
        ? {
            insurance_product_id: effectiveInsuranceId ? Number(effectiveInsuranceId) : null,
            insurance_charge_mode: insuranceChargeMode,
            insurance_beneficiary_name: effectiveInsuranceId ? beneficiaryName.trim() || null : null,
            insurance_beneficiary_relationship: effectiveInsuranceId ? beneficiaryRelationship.trim() || null : null,
          }
        : {}),
      ...(customFields.length ? { custom_fields: customFieldsPayload(customFields, customValues) } : {}),
      ...extra,
    };

    try {
      setSaving(true);
      // Cliente creado sin señal: no existe todavía en el servidor, la solicitud va directo a la cola.
      if (isLocalCustomerId(customer.id)) throw Object.assign(new Error("cliente sin registrar"), { localCustomer: true });
      if (editLoanId) {
        const res = await updateLoanRequest(session.token, editLoanId, payload);
        setResult({ ...res, loan_id: editLoanId, edited: true });
        setStep(4);
        return;
      }
      const res = await createLoanRequest(session.token, payload);
      clientRefRef.current = null;
      setResult(res);
      setStep(4);
    } catch (e) {
      const data = e?.data;
      if (editLoanId && isNetworkError(e)) {
        setError("Sin señal: modificar una solicitud necesita conexión. Intente de nuevo cuando tenga señal.");
      } else if (isNetworkError(e)) {
        // Sin señal: se ofrece guardar la solicitud en el teléfono y enviarla sola al volver la conexión.
        confirmAction(
          "Sin conexión",
          "No se pudo conectar al servidor. ¿Guardar esta solicitud en el teléfono para enviarla automáticamente cuando vuelva la señal?",
          async () => {
            try {
              await enqueue({
                type: "LOAN_REQUEST",
                label: `Solicitud de crédito ${money(toNumber(amount))} — ${customer?.customer_name || "cliente"}`,
                payload: { customerId: customer.id, customerName: customer?.customer_name, request: payload },
              });
              refreshPendingCount();
              clientRefRef.current = null;
              setResult({ pendingOffline: true });
              setStep(4);
            } catch (queueErr) {
              setError(queueErr?.message ?? "No se pudo guardar la solicitud para enviarla después");
            }
          },
          { confirmText: "Guardar" },
        );
      } else if (data?.code === "COLLATERAL_INSUFFICIENT") {
        setError("La garantía seleccionada no cubre el mínimo requerido para este monto. Agregá más garantías o consultá a tu supervisor.");
      } else if (Array.isArray(data?.missing_documents) && data.missing_documents.length > 0) {
        const list = data.missing_documents.map((d) => d.title || d.code).join(", ");
        setError(`El expediente del cliente está incompleto. Faltan: ${list}`);
      } else if (e?.status === 423) {
        setError(data?.message || "El día operativo de la sucursal no está abierto todavía.");
      } else {
        setError(e?.message ?? (editLoanId ? "No se pudo modificar la solicitud" : "No se pudo crear la solicitud"));
      }
    } finally {
      setSaving(false);
    }
  };

  const submit = () => {
    setError("");
    const validation = validateStep1() || validateCollateralCoverage();
    if (validation) {
      setError(validation);
      return;
    }
    confirmAction(
      editLoanId ? "Guardar cambios" : "Enviar solicitud",
      editLoanId
        ? `¿Confirmás guardar los cambios de la solicitud #${editLoanId} (${money(toNumber(amount))}) de ${customer?.customer_name}?`
        : `¿Confirmás enviar la solicitud de ${money(toNumber(amount))} para ${customer?.customer_name}?`,
      submitLoanRequest,
    );
  };

  // Modo edición: se carga la solicitud pendiente y se llena el formulario con sus datos.
  useEffect(() => {
    if (!editLoanId) return;
    let alive = true;
    (async () => {
      try {
        const res = await getLoanDetail(session.token, editLoanId);
        const loan = res?.data;
        if (!loan) throw new Error("No se encontró la solicitud");
        if (loan.status !== "PENDING") throw new Error("Solo se pueden modificar solicitudes pendientes de aprobación.");
        const cRes = await getCustomer(session.token, loan.customer_id);
        const c = cRes?.data?.customer || {};
        if (!alive) return;
        setCustomer({
          id: loan.customer_id,
          customer_name: c.customer_name || loan.customer_name,
          customer_code: c.customer_code || loan.customer_code,
          identification: c.identification || loan.customer_identification,
          conami_id_actividad_economica: c.conami_id_actividad_economica,
          is_prospect: c.is_prospect,
        });
        setBranchId(loan.branch_id);
        setAmount(formatAmountInput(String(loan.amount ?? "")));
        setTerm(String(loan.term ?? ""));
        setInterestRate(loan.interest_rate != null ? String(loan.interest_rate) : "");
        setDefaultedRate(loan.defaulted_rate ? String(loan.defaulted_rate) : "");
        setFee(Number(loan.fee) ? formatAmountInput(String(loan.fee)) : "");
        {
          const f = modeFromSaved(loan.fee_percentage);
          setFeeMode(f.mode);
          setFeePct(f.percent);
        }
        // Descontado al desembolsar: la prima está en insurance_upfront.
        const upfrontMode = String(loan.insurance_charge_mode || "").toUpperCase() === "DESEMBOLSO";
        const premiumValue = upfrontMode ? loan.insurance_upfront : loan.insurance;
        setInsurance(Number(premiumValue) ? formatAmountInput(String(premiumValue)) : "");
        if (loan.insurance_charge_mode) {
          setInsuranceChoice(loan.insurance_product_id ? String(loan.insurance_product_id) : "none");
          setInsuranceMode(String(loan.insurance_charge_mode).toUpperCase());
        }
        setBeneficiaryName(loan.insurance_beneficiary_name || "");
        setBeneficiaryRelationship(loan.insurance_beneficiary_relationship || "");
        setOtherCharges(Number(loan.other_charges) ? formatAmountInput(String(loan.other_charges)) : "");
        setDeduction(Number(loan.deduction) ? formatAmountInput(String(loan.deduction)) : "");
        {
          const o = modeFromSaved(loan.other_charges_percentage);
          setOtherMode(o.mode);
          setOtherPct(o.percent);
          const d = modeFromSaved(loan.deduction_percentage);
          setDeductionMode(d.mode);
          setDeductionPct(d.percent);
        }
        setRenewalAllowed(!Number(loan.is_restructuring) && (!loan.modification_type || loan.modification_type === "NORMAL"));
        setRenewsLoanId(loan.modification_parent_loan_id || null);
        setPromoterId(loan.promoter_id ?? null);
        setVendorId(loan.vendor_id ?? null);
        if (loan.product_id) setProductId(loan.product_id);
        if (loan.request_date) setRequestDate(String(loan.request_date).slice(0, 10));
        if (loan.due_date) setDueDate(String(loan.due_date).slice(0, 10));
        if (loan.first_payment_date) {
          setFirstPaymentDate(String(loan.first_payment_date).slice(0, 10));
          setFirstPaymentAuto(false);
        }
        setProrateFirst(loan.prorate_first_installment == null || Number(loan.prorate_first_installment) !== 0);
        const keep = {};
        COMPLEMENTARY_FIELDS.forEach(({ key }) => { if (loan[key] != null) keep[key] = loan[key]; });
        setExtra(keep);
        setEditFrequencyTag(loan.frequency || null);
        getLoanGuarantors(session.token, editLoanId)
          .then((rows) => { if (alive) setSavedGuarantors(guarantorRows(rows)); })
          .catch(() => {});
      } catch (e) {
        if (alive) setEditError(e?.message ?? "No se pudo cargar la solicitud");
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editLoanId]);

  // La frecuencia viene como etiqueta (tag): se elige cuando ya se cargó el catálogo.
  const [editFrequencyTag, setEditFrequencyTag] = useState(null);
  useEffect(() => {
    if (!editFrequencyTag || !frecuencies.length) return;
    const f = frecuencies.find((x) => x.tag === editFrequencyTag);
    if (f) setFrequencyId(f.id);
  }, [editFrequencyTag, frecuencies]);

  const canCreate = session?.permissions?.includes("creditos.insertar");
  if (editLoanId && !customer) {
    return (
      <SafeAreaView style={[styles.safe, { alignItems: "center", justifyContent: "center", padding: SPACING.xl }]}>
        {editError ? (
          <>
            <Text style={{ color: COLORS.danger, textAlign: "center" }}>{editError}</Text>
            <Button onPress={() => navigation.goBack()} style={{ marginTop: SPACING.md }}>Volver</Button>
          </>
        ) : (
          <ActivityIndicator />
        )}
      </SafeAreaView>
    );
  }
  if (!canCreate) {
    return (
      <SafeAreaView style={[styles.safe, { alignItems: "center", justifyContent: "center", padding: SPACING.xl }]}>
        <MaterialCommunityIcons name="lock-outline" size={48} color={COLORS.muted} />
        <Text style={{ marginTop: SPACING.md, color: COLORS.muted, textAlign: "center" }}>
          No tenés permiso para crear solicitudes de crédito.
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
              title="Nueva solicitud"
              onBack={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate("CreditsHome"))}
            />
            <Text style={styles.sub}>Buscá el cliente para el que vas a registrar la solicitud</Text>
            <TextInput
              mode="outlined"
              label="Nombre o cédula"
              value={query}
              onChangeText={onSearchChange}
              autoCapitalize="none"
              style={{ backgroundColor: COLORS.card, marginTop: SPACING.md }}
              outlineStyle={{ borderRadius: RADIUS.md, borderColor: COLORS.border }}
              left={<TextInput.Icon icon="magnify" />}
            />
            <HelperText type="error" visible={!!error}>{error}</HelperText>
            {searching && <ActivityIndicator style={{ marginTop: SPACING.md }} />}
            <FlatList
              data={results}
              keyExtractor={(item) => String(item.id)}
              scrollEnabled={false}
              renderItem={({ item }) => (
                <Card style={styles.row} onPress={() => pickCustomer(item)}>
                  <Text style={styles.name}>{item.customer_name}</Text>
                  {Number(item.is_prospect) === 1 && (
                    <Text style={[styles.muted, { color: COLORS.warning, fontWeight: "700" }]}>Pendiente de aprobación</Text>
                  )}
                  {!!item.customer_code && <Text style={styles.muted}>Código: {item.customer_code}</Text>}
                  <CopyableId label="Cédula: " value={item.identification} textStyle={styles.muted} />
                </Card>
              )}
            />
          </Animated.View>
        )}

        {step === 1 && (
          <Animated.View entering={FadeInDown} exiting={FadeOut}>
            <StepHeader
              step={1}
              title={withCode(customer?.customer_name, customer?.customer_code)}
              onBack={() => (editLoanId ? navigation.goBack() : setStep(0))}
            />
            {!!editLoanId && (
              <View style={[styles.card, { backgroundColor: COLORS.warningSoft, borderColor: COLORS.warning, marginBottom: SPACING.sm }]}>
                <Text style={{ fontWeight: "800", color: COLORS.text }}>Modificando la solicitud #{editLoanId}</Text>
                <Text style={{ color: COLORS.muted, fontSize: 12 }}>
                  Sigue pendiente de aprobación. Al guardar, las aprobaciones que ya hubiera se reinician.
                </Text>
              </View>
            )}

            <LoanAlerts identityStatus={identityStatus} represtamo={represtamo} />

            {!editLoanId && infoStatus && ["OVERDUE", "DUE_SOON"].includes(infoStatus.status) && (
              <View style={{ marginBottom: SPACING.sm, gap: SPACING.xs }}>
                <InfoUpdateBanner status={infoStatus} />
                {isInfoUpdateBlocked(infoStatus) && (
                  <Button
                    mode="contained"
                    icon="account-sync-outline"
                    onPress={() => navigation.navigate("Clientes", { screen: "CustomerInfoUpdate", params: { customerId: customer?.id, customerName: customer?.customer_name } })}
                    style={{ borderRadius: RADIUS.md, alignSelf: "flex-start" }}
                  >
                    Actualizar cliente
                  </Button>
                )}
              </View>
            )}

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Sucursal</Text>
              <View style={styles.chipsRow}>
                {branches.map((b) => (
                  <Chip
                    key={b.id}
                    selected={branchId === b.id}
                    onPress={() => setBranchId(b.id)}
                    style={{ backgroundColor: branchId === b.id ? COLORS.primarySoft : COLORS.bg }}
                  >
                    {b.name}
                  </Chip>
                ))}
              </View>
            </View>

            {productsEnabled && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Producto financiero</Text>
                <CatalogPickerField
                  label="Producto"
                  value={productId}
                  options={availableProducts.map((p) => ({ id: p.id, label: `${p.code ? `${p.code} · ` : ""}${p.name}` }))}
                  onChange={chooseProduct}
                />
                {!!selectedProduct && (
                  <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: SPACING.xs }}>
                    {[
                      selectedProduct.min_amount != null || selectedProduct.max_amount != null
                        ? `Monto: ${selectedProduct.min_amount != null ? money(selectedProduct.min_amount) : "—"} a ${selectedProduct.max_amount != null ? money(selectedProduct.max_amount) : "—"}`
                        : null,
                      selectedProduct.min_term_months != null || selectedProduct.max_term_months != null
                        ? `Plazo: ${selectedProduct.min_term_months ?? "—"} a ${selectedProduct.max_term_months ?? "—"} meses`
                        : null,
                      selectedProduct.min_interest_rate != null || selectedProduct.max_interest_rate != null
                        ? `Tasa mensual: ${selectedProduct.min_interest_rate ?? "—"}% a ${selectedProduct.max_interest_rate ?? "—"}%`
                        : null,
                      frequenciesOf(selectedProduct).length ? `Frecuencias: ${frequenciesOf(selectedProduct).join(", ")}` : null,
                    ]
                      .filter(Boolean)
                      .join("  ·  ") || "Sin límites propios: rige la política general."}
                  </Text>
                )}
              </View>
            )}

            {customer?.id && !isLocalCustomerId(customer.id) && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Evaluación financiera</Text>
                {evaluation?.id ? (
                  <Chip icon="chart-line" style={{ alignSelf: "flex-start", backgroundColor: COLORS.successSoft }}>
                    Evaluación #{evaluation.id} vigente
                  </Chip>
                ) : (
                  <Text style={{ color: isProspectCustomer ? COLORS.warning : COLORS.muted, fontWeight: "700" }}>
                    {isProspectCustomer
                      ? "Cliente pendiente de aprobación: falta digitar su evaluación financiera (obligatoria)."
                      : "Este cliente no tiene evaluación financiera."}
                  </Text>
                )}
                {canEvaluate ? (
                  <Button
                    mode={evaluation?.id ? "outlined" : "contained-tonal"}
                    icon="chart-box-outline"
                    onPress={() =>
                      navigation.navigate("Clientes", {
                        screen: "CustomerEvaluation",
                        params: { customerId: customer.id, customerName: customer.customer_name },
                      })
                    }
                    style={{ marginTop: SPACING.xs, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
                  >
                    {evaluation?.id ? "Actualizar evaluación financiera" : "Digitar evaluación financiera"}
                  </Button>
                ) : (
                  <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: SPACING.xs }}>
                    Su rol no tiene permiso para registrar evaluaciones financieras (clientes.evaluacion.insertar).
                    {isProspectCustomer ? " Este cliente nuevo la necesita: pídale a un promotor u oficial de crédito que la digite." : ""}
                  </Text>
                )}
              </View>
            )}

            {(promoters.length > 0 || collectors.length > 0) && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Personal a cargo</Text>
                {promoters.length > 0 && (
                  <CatalogPickerField
                    label="Promotor"
                    value={promoterId}
                    options={promoters.map((p) => ({ id: p.id, label: p.name }))}
                    onChange={setPromoterId}
                    allowClear
                  />
                )}
                {collectors.length > 0 && (
                  <CatalogPickerField
                    label="Gestor (ruta que lo va a cobrar) *"
                    value={vendorId}
                    options={collectors.map((c) => ({ id: c.id, label: c.name }))}
                    onChange={setVendorId}
                    allowClear
                  />
                )}
              </View>
            )}

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Monto y plazo</Text>
              <TextInput
                mode="outlined"
                label="Monto solicitado"
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                style={{ backgroundColor: COLORS.card }}
                outlineStyle={{ borderRadius: RADIUS.md }}
                left={<TextInput.Icon icon="cash" />}
              />
              <TextInput
                mode="outlined"
                label="Plazo (meses)"
                value={term}
                onChangeText={setTerm}
                keyboardType="number-pad"
                style={{ backgroundColor: COLORS.card, marginTop: SPACING.sm }}
                outlineStyle={{ borderRadius: RADIUS.md }}
                left={<TextInput.Icon icon="calendar-range" />}
              />
              {frecuencies.length > 0 && (
                <CatalogPickerField
                  label="Frecuencia de pago"
                  value={frequencyId}
                  options={frecuencies.map((f) => ({ id: f.id, label: f.name }))}
                  onChange={setFrequencyId}
                />
              )}
              <Button
                mode="outlined"
                onPress={() => setShowDate("request")}
                style={{ marginTop: SPACING.sm, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
                icon="calendar"
              >
                Solicitud: {requestDate}
              </Button>
              {selectedFrequency?.tag === "V" && (
                <Button
                  mode="outlined"
                  onPress={() => setShowDate("due")}
                  style={{ marginTop: SPACING.sm, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
                  icon="calendar-end"
                >
                  Vencimiento: {dueDate}
                </Button>
              )}
              {selectedFrequency && selectedFrequency.tag !== "V" && !!firstPaymentDate && (
                <View style={{ marginTop: SPACING.sm }}>
                  <Button
                    mode="outlined"
                    onPress={() => setShowDate("first")}
                    style={{ borderRadius: RADIUS.md, alignSelf: "flex-start" }}
                    icon="calendar-start"
                  >
                    Primera cuota: {firstPaymentDate}
                  </Button>
                  <HelperText type="info" visible style={{ paddingHorizontal: 0 }}>
                    {firstPaymentAuto
                      ? "Sugerida por la frecuencia. Tóquela para cambiarla."
                      : "Fecha pactada con el cliente."}
                  </HelperText>
                  {!firstPaymentAuto && (
                    <Button compact mode="text" onPress={() => setFirstPaymentAuto(true)} style={{ alignSelf: "flex-start" }}>
                      Usar la fecha sugerida
                    </Button>
                  )}
                </View>
              )}
              {prorationAvailable && (
                <View style={{ marginTop: SPACING.xs }}>
                  <Checkbox.Item
                    label="Interés de la primera cuota según los días"
                    status={prorateFirst ? "checked" : "unchecked"}
                    onPress={() => setProrateFirst((v) => !v)}
                    position="leading"
                    style={{ paddingHorizontal: 0 }}
                    labelStyle={{ textAlign: "left", color: COLORS.text }}
                    testID="prorate-first-installment"
                  />
                  <HelperText type="info" visible style={{ paddingHorizontal: 0 }}>
                    {prorateFirst
                      ? "Cobra el interés de los días hasta la primera cuota; el resto se reparte en las demás."
                      : "Todas las cuotas con el mismo interés."}
                  </HelperText>
                </View>
              )}
              <DateWheelPicker
                visible={!!showDate}
                title={showDate === "request" ? "Fecha de solicitud" : showDate === "first" ? "Fecha de la primera cuota" : "Fecha de vencimiento"}
                value={showDate === "request" ? requestDate : showDate === "first" ? firstPaymentDate : dueDate}
                minYear={new Date().getFullYear() - 1}
                maxYear={new Date().getFullYear() + 15}
                onCancel={() => setShowDate(null)}
                onConfirm={(iso) => {
                  const target = showDate;
                  setShowDate(null);
                  if (!iso) return;
                  if (target === "request") setRequestDate(iso);
                  else if (target === "first") {
                    setFirstPaymentDate(iso);
                    setFirstPaymentAuto(false);
                  } else setDueDate(iso);
                }}
              />
            </View>

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Tasas y cargos</Text>
              <TextInput
                mode="outlined"
                label="Tasa de interés % mensual"
                value={interestRate}
                onChangeText={setInterestRate}
                keyboardType="decimal-pad"
                style={{ backgroundColor: COLORS.card }}
                outlineStyle={{ borderRadius: RADIUS.md }}
                left={<TextInput.Icon icon="percent" />}
              />
              <TextInput
                mode="outlined"
                label="Tasa de mora % (opcional)"
                value={defaultedRate}
                onChangeText={setDefaultedRate}
                keyboardType="decimal-pad"
                style={{ backgroundColor: COLORS.card, marginTop: SPACING.sm }}
                outlineStyle={{ borderRadius: RADIUS.md }}
                left={<TextInput.Icon icon="percent-outline" />}
              />
              {/* Cada cargo se oculta si la empresa lo deshabilitó por política
                  (fee/other_charges/deduction_enabled). El servidor también lo
                  valida. El seguro queda fuera: tiene su propio flujo. */}
              {feeEnabled && (
                <ChargeField
                  label="Comisión por desembolso (opcional)"
                  icon="cash-minus"
                  mode={feeMode}
                  onModeChange={setFeeMode}
                  amount={fee}
                  onAmountChange={setFee}
                  percent={feePct}
                  onPercentChange={setFeePct}
                  loanAmount={amount}
                  style={{ marginTop: SPACING.sm }}
                />
              )}
              <TextInput
                mode="outlined"
                label={selectedInsurance && insuranceEnabled ? "Prima del seguro" : "Cargos por seguros (opcional)"}
                value={insurance}
                onChangeText={setInsurance}
                disabled={Boolean(insuranceEnabled && selectedInsurance)}
                keyboardType="decimal-pad"
                style={{ backgroundColor: COLORS.card, marginTop: SPACING.sm }}
                outlineStyle={{ borderRadius: RADIUS.md }}
                left={<TextInput.Icon icon="shield-check-outline" />}
              />
              {otherChargesEnabled && (
                <ChargeField
                  label="Cargos administrativos (opcional)"
                  icon="file-document-outline"
                  mode={otherMode}
                  onModeChange={setOtherMode}
                  amount={otherCharges}
                  onAmountChange={setOtherCharges}
                  percent={otherPct}
                  onPercentChange={setOtherPct}
                  loanAmount={amount}
                  style={{ marginTop: SPACING.sm }}
                />
              )}
              {deductionEnabled && (
                <ChargeField
                  label="Deducción (opcional)"
                  icon="cash-remove"
                  mode={deductionMode}
                  onModeChange={setDeductionMode}
                  amount={deduction}
                  onAmountChange={setDeduction}
                  percent={deductionPct}
                  onPercentChange={setDeductionPct}
                  loanAmount={amount}
                  style={{ marginTop: SPACING.sm }}
                />
              )}
            </View>

            {renewalAllowed && (
              <RenewalDeductionCard
                loans={activeSummary?.loans || []}
                renewsLoanId={renewsLoanId}
                onChange={setRenewsLoanId}
                quote={renewalQuote}
                net={renewalNet}
                cardStyle={styles.card}
              />
            )}

            {insuranceEnabled && (insuranceOptions.data.length > 0 || insuranceRequired || selectedInsurance) && (
              <View style={styles.card}>
                <Text style={{ fontWeight: "800", color: COLORS.text, marginBottom: SPACING.sm }}>
                  Seguro del crédito{insuranceRequired ? " (obligatorio en este producto)" : ""}
                </Text>
                <CatalogPickerField
                  label="Seguro"
                  value={effectiveInsuranceId ? String(effectiveInsuranceId) : "none"}
                  options={[
                    ...(insuranceRequired ? [] : [{ id: "none", label: "Sin seguro" }]),
                    ...[
                      ...insuranceOptions.data,
                      ...(selectedInsurance && !insuranceOptions.data.some((o) => String(o.id) === String(selectedInsurance.id))
                        ? [selectedInsurance]
                        : []),
                    ].map((o) => ({
                      id: String(o.id),
                      label: `${[o.provider_name, o.name].filter(Boolean).join(" · ")} — ${insurancePremiumLabel(o)}`,
                    })),
                  ]}
                  onChange={chooseInsurance}
                />
                {selectedProduct?.insurance_product_id && String(selectedProduct.insurance_product_id) === String(effectiveInsuranceId) ? (
                  <HelperText type="info" style={{ paddingHorizontal: 0 }}>Propuesto por el producto financiero.</HelperText>
                ) : null}
                {effectiveInsuranceId ? (
                  <>
                    <Text style={{ color: COLORS.text, fontWeight: "700", marginTop: SPACING.sm }}>
                      Prima: {money(toNumber(insurance) || 0)}
                    </Text>
                    <Text style={{ color: COLORS.muted, marginTop: SPACING.sm }}>Forma de cobro de la prima</Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.xs }}>
                      {[
                        ["CUOTAS", "En las cuotas"],
                        ["DESEMBOLSO", "Descontada al desembolsar"],
                      ].map(([mode, label]) => (
                        <Chip
                          key={mode}
                          selected={insuranceChargeMode === mode}
                          onPress={() => setInsuranceMode(mode)}
                          showSelectedCheck
                          mode={insuranceChargeMode === mode ? "flat" : "outlined"}
                        >
                          {label}
                        </Chip>
                      ))}
                    </View>
                    <HelperText type="info" style={{ paddingHorizontal: 0 }}>
                      {insuranceChargeMode === "DESEMBOLSO"
                        ? `Se descuentan ${money(toNumber(insurance) || 0)} del neto a entregar; las cuotas no llevan seguro.`
                        : "La prima se suma a las cuotas del plan de pagos."}
                    </HelperText>
                    <TextInput
                      mode="outlined"
                      label="Beneficiario (opcional)"
                      value={beneficiaryName}
                      onChangeText={setBeneficiaryName}
                      maxLength={150}
                      style={{ backgroundColor: COLORS.card }}
                      outlineStyle={{ borderRadius: RADIUS.md }}
                      left={<TextInput.Icon icon="account-heart-outline" />}
                    />
                    <TextInput
                      mode="outlined"
                      label="Parentesco (opcional)"
                      value={beneficiaryRelationship}
                      onChangeText={setBeneficiaryRelationship}
                      maxLength={100}
                      style={{ backgroundColor: COLORS.card, marginTop: SPACING.sm }}
                      outlineStyle={{ borderRadius: RADIUS.md }}
                      left={<TextInput.Icon icon="account-group-outline" />}
                    />
                  </>
                ) : null}
              </View>
            )}

            {canQuote && <QuoteCard quote={quote} frequency={selectedFrequency} showHint />}

            {COMPLEMENTARY_FIELDS.some(({ catalogKey }) => (loanCatalogs[catalogKey] || []).length > 0) && (
              <View style={styles.card}>
                <Button
                  mode="text"
                  onPress={() => setShowExtra((v) => !v)}
                  icon={showExtra ? "chevron-up" : "chevron-down"}
                  contentStyle={{ flexDirection: "row-reverse" }}
                  style={{ alignSelf: "flex-start" }}
                >
                  Datos complementarios del crédito
                </Button>
                {showExtra && COMPLEMENTARY_FIELDS.map(({ key, label, catalogKey, labelField }) => {
                  const rows = loanCatalogs[catalogKey] || [];
                  if (rows.length === 0) return null;
                  return (
                    <CatalogPickerField
                      key={key}
                      label={label}
                      value={extra[key]}
                      options={rows.map((r) => ({ id: r.id, label: r[labelField || "name"] || r.name || r.description || String(r.id) }))}
                      onChange={(id) => setExtra((prev) => ({ ...prev, [key]: id }))}
                      allowClear={!lockedKeys.includes(key)}
                      disabled={lockedKeys.includes(key)}
                    />
                  );
                })}
              </View>
            )}

            {fieldsInSection(customFields, "conditions").length > 0 && (
              <View style={styles.card}>
                <CustomFieldInputs
                  fields={customFields}
                  section="conditions"
                  values={customValues}
                  errors={customErrors}
                  onChange={(k, v) => setCustomValues((prev) => ({ ...prev, [k]: v }))}
                />
              </View>
            )}

            <HelperText type="error" visible={!!error}>{error}</HelperText>

            <Button
              mode="contained"
              onPress={async () => {
                // Cliente nuevo sin evaluación en pantalla: se consulta al servidor justo ahora, por si ya la
                // digitaron en otra pantalla y esta no se enteró (así no se bloquea el paso por un dato viejo).
                const fresh = isProspect && !evaluation?.id ? await refreshEvaluation() : null;
                const v = validateStep1(fresh);
                if (v) { setError(v); return; }
                setError("");
                setStep(2);
              }}
              style={{ marginTop: SPACING.md, borderRadius: RADIUS.md }}
              contentStyle={{ height: 46 }}
              labelStyle={{ fontWeight: "700" }}
            >
              Continuar
            </Button>
          </Animated.View>
        )}

        {step === 2 && (
          <Animated.View entering={FadeInDown} exiting={FadeOut}>
            <StepHeader step={2} title="Garantías" onBack={() => setStep(1)} />
            <Text style={styles.sub}>Opcional — seleccioná las garantías del cliente que respaldan este crédito.</Text>

            {availableGuarantees.length === 0 ? (
              <View style={[styles.card, { marginTop: SPACING.md }]}>
                <Text style={{ color: COLORS.muted }}>
                  Este cliente no tiene garantías disponibles todavía.
                </Text>
              </View>
            ) : (
              <FlatList
                data={availableGuarantees}
                keyExtractor={(item) => String(item.id)}
                scrollEnabled={false}
                style={{ marginTop: SPACING.md }}
                renderItem={({ item }) => {
                  const checked = selectedGuaranteeIds.includes(item.id);
                  const photoList = guaranteePhotos[item.id] || [];
                  return (
                    <Card style={styles.row}>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <Checkbox status={checked ? "checked" : "unchecked"} onPress={() => toggleGuarantee(item.id)} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.name}>{item.article}{item.brand ? ` · ${item.brand}` : ""}</Text>
                          <Text style={styles.muted}>{money2(item.available_value) || "Sin valor registrado"}</Text>
                          {!!guaranteeExtraSummary(item) && <Text style={styles.muted}>{guaranteeExtraSummary(item)}</Text>}
                        </View>
                      </View>
                      {photoList.length > 0 && (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs }}>
                          {photoList.map((p) => (
                            <Image
                              key={p.id}
                              source={{ uri: p.url }}
                              style={{ width: 56, height: 56, borderRadius: RADIUS.sm, borderWidth: 1, borderColor: COLORS.border, backgroundColor: "#fff" }}
                              resizeMode="cover"
                            />
                          ))}
                        </View>
                      )}
                      {canPhotoGuarantee && (
                        <Button
                          compact
                          mode="outlined"
                          icon="camera-plus-outline"
                          onPress={() => captureGuaranteePhoto(item.id)}
                          loading={uploadingGuaranteeId === item.id}
                          disabled={uploadingGuaranteeId !== null}
                          style={{ marginTop: SPACING.xs, alignSelf: "flex-start", borderRadius: RADIUS.md }}
                        >
                          {photoList.length > 0 ? `Agregar otra foto (${photoList.length})` : "Agregar foto"}
                        </Button>
                      )}
                    </Card>
                  );
                }}
              />
            )}

            {canEditCustomer && (
              <Button
                mode="outlined"
                icon="plus"
                onPress={() => setShowAddGuarantee(true)}
                style={{ marginTop: SPACING.sm, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
              >
                Agregar garantía
              </Button>
            )}

            {canUploadDocs && checklist.length === 0 && customer?.id && !isLocalCustomerId(customer.id) && (
              <View style={[styles.card, { marginTop: SPACING.md }]}>
                <Text style={styles.cardTitle}>Documentos del cliente</Text>
                <Text style={{ color: COLORS.muted, marginBottom: SPACING.xs }}>
                  Suba la cédula, comprobantes y demás archivos del cliente.
                </Text>
                <Button
                  mode="contained-tonal"
                  icon="folder-image"
                  onPress={() =>
                    navigation.navigate("Clientes", {
                      screen: "CustomerDocuments",
                      params: { customerId: customer.id, customerName: customer.customer_name },
                    })
                  }
                  style={{ borderRadius: RADIUS.md }}
                >
                  Subir documentos
                </Button>
              </View>
            )}

            {canUploadDocs && checklist.length > 0 && (
              <View style={[styles.card, { marginTop: SPACING.md }]}>
                <Text style={styles.cardTitle}>Documentos del cliente</Text>
                {checklist.map((item) => (
                  <View
                    key={item.code}
                    style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: SPACING.xs }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: COLORS.text, fontWeight: "600" }}>
                        {item.title}{item.is_mandatory ? " *" : ""}
                      </Text>
                      <Text style={{ color: item.status === "OK" ? COLORS.success : COLORS.muted, fontSize: 12 }}>
                        {item.status === "OK" ? "Cargado" : "Pendiente"}
                      </Text>
                    </View>
                    <IconButton
                      icon={item.status === "OK" ? "camera-plus-outline" : "camera-outline"}
                      onPress={() => captureDocument(item)}
                      loading={uploadingCode === item.code}
                      disabled={uploadingCode !== null}
                    />
                  </View>
                ))}
              </View>
            )}

            {fieldsInSection(customFields, "guarantees").length > 0 && (
              <View style={[styles.card, { marginTop: SPACING.md }]}>
                <CustomFieldInputs
                  fields={customFields}
                  section="guarantees"
                  values={customValues}
                  errors={customErrors}
                  onChange={(k, v) => setCustomValues((prev) => ({ ...prev, [k]: v }))}
                />
              </View>
            )}

            {guarantorsEnabled && (
              <View style={[styles.card, { marginTop: SPACING.md }]}>
                <Text style={styles.cardTitle}>
                  Fiadores{guarantorRequired ? " *" : ""}
                </Text>
                <Text style={[styles.muted, { marginBottom: SPACING.sm }]}>
                  {guarantorRequired
                    ? "Obligatorio: agregue al menos un fiador (cliente marcado como Fiador o Ambos)."
                    : "Opcional — vincule uno o más fiadores (clientes marcados como Fiador o Ambos)."}
                </Text>
                <LoanGuarantorPicker
                  candidates={guarantorOptions}
                  selected={guarantorsNow}
                  onAdd={addGuarantor}
                  onRemove={removeGuarantor}
                  disabled={guarantorBusy}
                />
              </View>
            )}

            <HelperText type="error" visible={!!error}>{error}</HelperText>

            <Button
              mode="contained"
              onPress={continueFromGuarantees}
              style={{ marginTop: SPACING.md, borderRadius: RADIUS.md }}
              contentStyle={{ height: 46 }}
              labelStyle={{ fontWeight: "700" }}
            >
              Continuar
            </Button>
          </Animated.View>
        )}

        <Portal>
          <Modal
            visible={showAddGuarantee}
            onDismiss={() => setShowAddGuarantee(false)}
            contentContainerStyle={guaranteeModalStyle}
          >
            <KeyboardAwareScroll style={{ maxHeight: 520 }}>
              <Text variant="titleMedium" style={{ fontWeight: "800", color: COLORS.text, marginBottom: SPACING.sm }}>
                Nueva garantía
              </Text>
              <TextInput
                mode="outlined"
                label="Artículo"
                value={newArticle}
                onChangeText={setNewArticle}
                style={{ backgroundColor: COLORS.card, marginBottom: SPACING.sm }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
              <TextInput
                mode="outlined"
                label="Marca (opcional)"
                value={newBrand}
                onChangeText={setNewBrand}
                style={{ backgroundColor: COLORS.card, marginBottom: SPACING.sm }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
              <TextInput
                mode="outlined"
                label="Serie (opcional)"
                value={newSeries}
                onChangeText={setNewSeries}
                style={{ backgroundColor: COLORS.card, marginBottom: SPACING.sm }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
              <TextInput
                mode="outlined"
                label="Valor estimado"
                value={newValue}
                onChangeText={setNewValue}
                keyboardType="decimal-pad"
                style={{ backgroundColor: COLORS.card }}
                outlineStyle={{ borderRadius: RADIUS.md }}
                left={<TextInput.Icon icon="cash" />}
              />
              <GuaranteeExtraFields value={newExtra} onChange={setNewExtra} disabled={savingGuarantee} />
              {canPhotoGuarantee && (
                <View style={{ marginTop: SPACING.md }}>
                  <Text style={styles.name}>Fotos de la garantía (opcional)</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.xs }}>
                    {newPhotos.map((f, i) => (
                      <View key={`${f.uri}-${i}`} style={{ width: 104 }}>
                        <Image source={{ uri: f.uri }} style={{ width: 104, height: 104, borderRadius: RADIUS.md, backgroundColor: COLORS.bg }} resizeMode="cover" />
                        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                          <Button compact onPress={() => replaceNewPhoto(i)} disabled={savingGuarantee} labelStyle={{ fontSize: 11 }}>
                            Cambiar
                          </Button>
                          <Button compact textColor={COLORS.danger} onPress={() => removeNewPhoto(i)} disabled={savingGuarantee} labelStyle={{ fontSize: 11 }}>
                            Quitar
                          </Button>
                        </View>
                      </View>
                    ))}
                  </View>
                  {newPhotos.length < MAX_NEW_PHOTOS && (
                    <Button
                      mode="outlined"
                      icon="camera-plus-outline"
                      onPress={addNewPhoto}
                      disabled={savingGuarantee}
                      style={{ marginTop: SPACING.xs, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
                    >
                      {newPhotos.length ? "Agregar otra foto" : "Agregar foto"}
                    </Button>
                  )}
                  <Text style={[styles.muted, { marginTop: SPACING.xs, fontSize: 12 }]}>
                    Las fotos se pueden cambiar o quitar mientras no guardes. Ya guardada la garantía quedan definitivas: no se pueden reemplazar ni eliminar desde la app.
                  </Text>
                </View>
              )}
              <Button
                mode="contained"
                onPress={addGuarantee}
                loading={savingGuarantee}
                disabled={savingGuarantee}
                style={{ marginTop: SPACING.md, borderRadius: RADIUS.md }}
              >
                Guardar garantía
              </Button>
            </KeyboardAwareScroll>
          </Modal>
        </Portal>

        {step === 3 && (
          <Animated.View entering={FadeInDown} exiting={FadeOut}>
            <StepHeader step={3} title="Confirmar" onBack={() => setStep(2)} />
            <BusinessDayBanner status={businessDayStatus} />

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{customer?.customer_name}</Text>
              {!!customer?.customer_code && <Text style={styles.muted}>Código: {customer.customer_code}</Text>}
              <CopyableId label="Cédula: " value={customer?.identification} textStyle={styles.muted} />

              <View style={{ marginTop: SPACING.md }}>
                <View style={styles.summaryRow}>
                  <Text style={{ color: COLORS.muted }}>Sucursal</Text>
                  <Text style={{ color: COLORS.text, fontWeight: "600" }}>{branches.find((b) => b.id === branchId)?.name || "-"}</Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={{ color: COLORS.muted }}>Monto</Text>
                  <Text style={{ color: COLORS.text, fontWeight: "600" }}>{money(toNumber(amount))}</Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={{ color: COLORS.muted }}>Plazo</Text>
                  <Text style={{ color: COLORS.text, fontWeight: "600" }}>{term} meses</Text>
                </View>
                {selectedFrequency && (
                  <View style={styles.summaryRow}>
                    <Text style={{ color: COLORS.muted }}>Frecuencia</Text>
                    <Text style={{ color: COLORS.text, fontWeight: "600" }}>{selectedFrequency.name}</Text>
                  </View>
                )}
                <View style={styles.summaryRow}>
                  <Text style={{ color: COLORS.muted }}>Tasa de interés</Text>
                  <Text style={{ color: COLORS.text, fontWeight: "600" }}>{interestRate}%</Text>
                </View>
                {[
                  selectedProduct ? ["Producto financiero", `${selectedProduct.code ? `${selectedProduct.code} · ` : ""}${selectedProduct.name}`] : null,
                  Number(defaultedRate) > 0 ? ["Tasa de mora", `${defaultedRate}%`] : null,
                  effFee > 0 ? ["Comisión por desembolso", `${money(effFee)}${feeMode === CHARGE_MODES.PERCENT ? ` (${feePct}%)` : ""}`] : null,
                  insuranceEnabled && selectedInsurance ? ["Seguro", selectedInsurance.name || "—"] : null,
                  toNumber(insurance) > 0
                    ? [insuranceUpfront > 0 ? "Seguro (descontado al desembolsar)" : "Cargos por seguros", money(toNumber(insurance))]
                    : null,
                  effOtherCharges > 0 ? ["Cargos administrativos", `${money(effOtherCharges)}${otherMode === CHARGE_MODES.PERCENT ? ` (${otherPct}%)` : ""}`] : null,
                  effDeduction > 0 ? ["Deducción", `${money(effDeduction)}${deductionMode === CHARGE_MODES.PERCENT ? ` (${deductionPct}%)` : ""}`] : null,
                  renewalPayoff > 0
                    ? [`Saldo a descontar (crédito #${renewalQuote.data?.loan?.credit_code || renewsLoanId})`, money(renewalPayoff)]
                    : null,
                  renewalPayoff > 0 ? ["Neto a entregar (estimado)", money(renewalNet - renewalPayoff)] : null,
                  selectedFrequency?.tag === "V" ? ["Fecha de vencimiento", dueDate] : null,
                  selectedFrequency && selectedFrequency.tag !== "V" && firstPaymentDate ? ["Primera cuota", firstPaymentDate] : null,
                ]
                  .filter(Boolean)
                  .map(([label, value]) => (
                    <View key={label} style={styles.summaryRow}>
                      <Text style={{ color: COLORS.muted }}>{label}</Text>
                      <Text style={{ color: COLORS.text, fontWeight: "600", flexShrink: 1, textAlign: "right" }}>{value}</Text>
                    </View>
                  ))}
                {selectedPromoter && (
                  <View style={styles.summaryRow}>
                    <Text style={{ color: COLORS.muted }}>Promotor</Text>
                    <Text style={{ color: COLORS.text, fontWeight: "600" }}>{selectedPromoter.name}</Text>
                  </View>
                )}
                {guarantorsEnabled && guarantorsNow.length > 0 && (
                  <View style={styles.summaryRow}>
                    <Text style={{ color: COLORS.muted }}>Fiadores</Text>
                    <Text style={{ color: COLORS.text, fontWeight: "600", flexShrink: 1, textAlign: "right" }}>{guarantorsNow.map((g) => g.label).join(", ")}</Text>
                  </View>
                )}
                {selectedGuaranteeIds.length > 0 && (
                  <View style={styles.summaryRow}>
                    <Text style={{ color: COLORS.muted }}>Garantías</Text>
                    <Text style={{ color: COLORS.text, fontWeight: "600" }}>{selectedGuaranteeIds.length} seleccionada(s)</Text>
                  </View>
                )}
              </View>
            </View>

            {canQuote && <QuoteCard quote={quote} frequency={selectedFrequency} />}

            {canQuote && (
              <LoanRiskSummary
                quote={quote}
                termMonths={Number(term)}
                amount={toNumber(amount)}
                deduction={effDeduction}
                insuranceUpfront={insuranceUpfront}
                evaluation={evaluation}
                guaranteeValue={guarantees
                  .filter((g) => selectedGuaranteeIds.includes(g.id))
                  .reduce((sum, g) => sum + Number(g.available_value ?? g.value ?? 0), 0)}
                minCoverage={getPolicy("min_collateral_coverage") != null && getPolicy("min_collateral_coverage") !== "" ? Number(getPolicy("min_collateral_coverage")) : null}
                activeSummary={activeSummary}
              />
            )}

            <HelperText type="error" visible={!!error}>{error}</HelperText>

            <Button
              mode="contained"
              onPress={submit}
              loading={saving}
              disabled={saving}
              style={{ marginTop: SPACING.md, borderRadius: RADIUS.md }}
              contentStyle={{ height: 46 }}
              labelStyle={{ fontWeight: "700" }}
            >
              {editLoanId ? "Guardar cambios" : "Enviar solicitud"}
            </Button>
          </Animated.View>
        )}

        {step === 4 && (
          <Animated.View entering={FadeIn} style={styles.successWrap}>
            <MaterialCommunityIcons name={result?.pendingOffline ? "cloud-upload-outline" : "clock-check-outline"} size={72} color={COLORS.warning} />
            <Text variant="headlineSmall" style={{ fontWeight: "800", color: COLORS.text }}>
              {result?.pendingOffline ? "Solicitud guardada sin conexión" : result?.edited ? "Solicitud modificada" : "Solicitud enviada"}
            </Text>
            <Text style={{ color: COLORS.muted, textAlign: "center" }}>
              {result?.pendingOffline
                ? `Solicitud para ${customer?.customer_name}. Se envía sola cuando vuelva la señal; si el servidor la rechaza la verá en Pendientes de sincronizar con el motivo.`
                : result?.edited
                  ? `Solicitud #${result?.loan_id} de ${customer?.customer_name} modificada; sigue pendiente de aprobación.`
                  : `Solicitud #${result?.loan_id} para ${customer?.customer_name}, quedó pendiente de aprobación.`}
            </Text>
            {result?.collateral_exception && (
              <Text style={{ color: COLORS.warning, textAlign: "center" }}>
                Nota: la garantía no cubre el mínimo requerido — queda registrada como excepción.
              </Text>
            )}
            <Button
              mode="contained"
              onPress={() => (result?.edited ? navigation.navigate("MyLoanRequests") : reset())}
              style={{ marginTop: SPACING.md, borderRadius: RADIUS.md }}
            >
              {result?.edited ? "Volver a Mis solicitudes" : "Registrar otra solicitud"}
            </Button>
          </Animated.View>
        )}
      </KeyboardAwareScroll>
    </SafeAreaView>
  );
}
