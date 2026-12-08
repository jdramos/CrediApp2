import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { View, StyleSheet, FlatList, Alert, Pressable, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Text,
  TextInput,
  Card,
  Chip,
  Button,
  ActivityIndicator,
  HelperText,
  IconButton,
  Portal,
  Modal,
  Divider,
} from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import DateWheelPicker from "../components/DateWheelPicker";
import useKeyboardModalStyle from "../components/useKeyboardModalStyle";
import * as Location from "expo-location";
import { SessionContext } from "../auth/SessionContext";
import { getAssignedLoans, logVisit, getMyLoanPayments, getPortfolioCollectors } from "../api/collectionsApi";
import { sendAutoSms } from "../utils/paymentSms";
import { buildShortVisitSms } from "../utils/visitSms";
import { isNetworkError } from "../api/credimasterClient";
import { getCustomer, saveCustomerLocation, getInfoUpdatesDue } from "../api/customerApi";
import { confirmAction } from "../utils/confirm";
import { enqueue } from "../offline/queue";
import { isConnected } from "../offline/network";
import { useSync } from "../offline/SyncProvider";
import { money, toNumber } from "../utils/format";
import { todayISO, shiftDay, ymdToDmy } from "../utils/date";
import { ACTION_TYPES, RESULTS, STAGES } from "../utils/collectionsCatalog";
import {
  openDirections,
  customerDestination,
  distanceMeters,
  formatDistance,
  planRoute,
  routeLength,
  openRouteInMaps,
  MAPS_MAX_STOPS,
} from "../utils/maps";
import { buildReminderMessage, callPhone, openSms, openWhatsApp, phoneOf } from "../utils/contact";
import AddressLines from "../components/AddressLines";
import PaymentReceiptModal from "../components/PaymentReceiptModal";
import PayoffModal from "../components/PayoffModal";
import { formatReceiptNumber } from "../utils/receipt";
import { ensureWorkday } from "../tracking/workday";
import OfflineNotice from "../components/OfflineNotice";
import { cachedFetch, readCache } from "../offline/cache";
import { COLORS } from "../theme/colors";
import CopyableId from "../components/CopyableId";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import KeyboardAwareScroll from "../components/KeyboardAwareScroll";
import { canRequestRestructure } from "../utils/restructure";

const emptyGestionForm = {
  action_type: "VISIT",
  action_date: todayISO(),
  result: "CONTACTED",
  stage: "PREVENTIVE",
  notes: "",
  promised_amount: "",
  promised_date: "",
  next_action_date: "", // "volver a visitar": avisa ese día y entra a "Por visitar hoy"
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  headerRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: SPACING.md, paddingTop: SPACING.sm },
  title: { fontWeight: "800", color: COLORS.text },
  sub: { color: COLORS.muted, marginTop: 2, paddingHorizontal: SPACING.lg },
  searchWrap: { paddingHorizontal: SPACING.lg, marginTop: SPACING.sm },
  listContent: { padding: SPACING.lg, paddingTop: SPACING.sm, paddingBottom: SPACING.xl, gap: SPACING.sm },
  row: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    ...SHADOW.card,
  },
  // El nombre va solo en su línea (ancho completo) y las etiquetas debajo: con
  // 2-3 etiquetas al lado el nombre se quedaba sin espacio y se partía letra
  // por letra.
  rowTop: { gap: SPACING.xs },
  rowTags: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs },
  name: { fontWeight: "700", color: COLORS.text, fontSize: 17 },
  chipRow: { gap: SPACING.xs, alignItems: "center", paddingRight: SPACING.lg },
  chipRowWrap: { marginTop: SPACING.xs, marginHorizontal: -SPACING.lg },
  muted: { color: COLORS.muted, marginTop: 2, fontSize: 14 },
  overdueRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    marginTop: SPACING.xs,
  },
  overdueText: { color: COLORS.danger, fontWeight: "700", fontSize: 15 },
  overdueAmount: { color: COLORS.danger, fontWeight: "800", fontSize: 17 },
  balancesRow: { flexDirection: "row", flexWrap: "wrap", columnGap: SPACING.lg, rowGap: SPACING.xs, marginTop: SPACING.sm },
  balanceLabel: { color: COLORS.muted, fontSize: 13 },
  balanceValue: { color: COLORS.text, fontWeight: "700", fontSize: 16 },
  empty: { textAlign: "center", color: COLORS.muted, marginTop: SPACING.xl, paddingHorizontal: SPACING.xl },
  actionsRow: { flexDirection: "row", gap: SPACING.xs, marginTop: SPACING.md },
  actionBtn: { flex: 1, borderRadius: RADIUS.md },
  actionBtnLabel: { fontSize: 13, marginVertical: 6 },
});

// Datos del crédito de la tarjeta (los manda el servidor en /api/collections/assigned; sin ellos la fila no se muestra).
const termLabel = (months) => {
  const n = Number(months);
  if (!Number.isFinite(n) || n <= 0) return "";
  const text = String(Math.round(n * 100) / 100);
  return `${text} ${n === 1 ? "mes" : "meses"}`;
};
const rateLabel = (item) => {
  if (item.loan_interest_rate == null) return "";
  const rate = `${Math.round(Number(item.loan_interest_rate) * 100) / 100}%`;
  const fixed = Number(item.loan_interest_fixed_amount);
  // Muchos créditos se pactan con un interés en monto fijo: se muestra junto a la tasa que resulta.
  return item.loan_interest_input_mode === "FIXED_AMOUNT" && fixed > 0 ? `${rate} · ${money(fixed)}` : rate;
};

// En mora = días de mora (hábiles, como el cierre) O cuota vencida con valor pendiente. Viernes sin pagar la
// cuota completa: el cierre guarda 0 días de mora pero el valor en mora; la tarjeta ya no dice «Al día»
// (dueño, 2026-12-06).
const isLate = (l) => Number(l?.days_overdue) > 0 || (Number(l?.overdue_installments) > 0 && Number(l?.overdue_amount) > 0);

export default function ClientPortfolioScreen() {
  const gestionModalStyle = useKeyboardModalStyle({
    backgroundColor: COLORS.card,
    margin: SPACING.lg,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    maxHeight: "85%",
  });
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const { refreshPendingCount } = useSync();

  const [search, setSearch] = useState("");
  const [loans, setLoans] = useState([]);
  // Política por empresa: con true la tarjeta muestra "a cobrar hoy" = cuota de
  // hoy + mora anterior en vez de la próxima cuota sola (dueño 2026-12-07).
  const [cuotaConMora, setCuotaConMora] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [managedIds, setManagedIds] = useState(new Set());

  // Supervisores (dueño 2026-11-17: «la opción para los supervisores de hacer
  // la gestión en la app»): además de su ruta ven la cartera de su equipo o la
  // de un gestor, y desde ahí gestionan y cobran. "mine" = su ruta, "team" =
  // todo su equipo, o el id del gestor. Sin ruta propia arranca en el equipo.
  const ownCollectorId = session?.user?.collector_id ? Number(session.user.collector_id) : null;
  const canSeeTeam = !!session?.permissions?.includes("creditos.productividad.ver");
  const [scope, setScope] = useState(() => (!ownCollectorId && canSeeTeam ? "team" : "mine"));
  const [teamCollectors, setTeamCollectors] = useState([]);
  useEffect(() => {
    if (!canSeeTeam) return;
    cachedFetch(`${session.user.id}:portfolioCollectors`, () => getPortfolioCollectors(session.token))
      .then((r) => setTeamCollectors((r?.data?.data || []).filter((c) => Number(c.id) !== ownCollectorId)))
      .catch(() => {});
  }, [canSeeTeam, session.token, session.user.id, ownCollectorId]);
  const scopeName =
    scope === "mine" ? null : scope === "team" ? "Mi equipo" : teamCollectors.find((c) => String(c.id) === String(scope))?.name || "Gestor";

  // Orden de la lista: "mora" (como lo manda el servidor: más atrasados primero)
  // o "near" (más cerca de la ubicación actual del cobrador, en línea recta,
  // usando la casa o el negocio guardados del cliente).
  const [sortMode, setSortMode] = useState("mora");
  const [myPos, setMyPos] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState("");

  // Filtro rápido de la cartera (ver FILTERS).
  const [filter, setFilter] = useState("all");

  // Historial rápido de pagos por crédito (se pide al abrir, no con la lista).
  const [historyOpen, setHistoryOpen] = useState(() => new Set());
  const [history, setHistory] = useState({}); // loan_id -> { loading, rows, total, error }
  const [receiptFor, setReceiptFor] = useState(null);
  const [payoffFor, setPayoffFor] = useState(null); // crédito del que se ve el saldo para cancelar

  const toggleHistory = async (loanId) => {
    const open = new Set(historyOpen);
    if (open.has(loanId)) {
      open.delete(loanId);
      setHistoryOpen(open);
      return;
    }
    open.add(loanId);
    setHistoryOpen(open);
    setHistory((h) => ({ ...h, [loanId]: { loading: true, rows: [], total: 0, error: "" } }));
    try {
      const res = await getMyLoanPayments(session.token, loanId, { limit: 5 });
      setHistory((h) => ({ ...h, [loanId]: { loading: false, rows: res?.data || [], total: res?.total || 0, error: "" } }));
    } catch (e) {
      setHistory((h) => ({
        ...h,
        [loanId]: {
          loading: false,
          rows: [],
          total: 0,
          error: isNetworkError(e) ? "Sin conexión: el historial necesita señal." : e?.message || "No se pudo cargar el historial",
        },
      }));
    }
  };

  // "Ver todos los pagos": trae el historial completo del crédito (puede tardar).
  const showAllHistory = async (loanId) => {
    setHistory((h) => ({ ...h, [loanId]: { ...(h[loanId] || { rows: [], total: 0 }), loading: true, error: "" } }));
    try {
      const res = await getMyLoanPayments(session.token, loanId, { limit: 500 });
      setHistory((h) => ({ ...h, [loanId]: { loading: false, rows: res?.data || [], total: res?.total || 0, error: "" } }));
    } catch (e) {
      setHistory((h) => ({
        ...h,
        [loanId]: {
          ...(h[loanId] || { rows: [], total: 0 }),
          loading: false,
          error: isNetworkError(e) ? "Sin conexión: el historial necesita señal." : e?.message || "No se pudo cargar el historial",
        },
      }));
    }
  };

  // Guardar la ubicación (casa o negocio) de un cliente que aún no la tiene.
  const [placeItem, setPlaceItem] = useState(null);
  const [placeBusy, setPlaceBusy] = useState(false);
  const canEditCustomer = session?.permissions?.includes("clientes.editar");

  const [gestionItem, setGestionItem] = useState(null);
  const [gestionForm, setGestionForm] = useState(emptyGestionForm);
  const [gestionError, setGestionError] = useState("");
  const [savingGestion, setSavingGestion] = useState(false);
  // Doble toque (2026-11-10): el botón se bloqueaba recién después de pedir el
  // GPS, que puede tardar segundos; cada toque grababa otra gestión. La ref
  // bloquea desde el primer toque y la referencia identifica la gestión en el
  // servidor (no la graba dos veces, ni al reintentar desde la cola).
  const savingGestionRef = useRef(false);
  const gestionRefRef = useRef(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showPromiseDatePicker, setShowPromiseDatePicker] = useState(false);
  const [cachedAt, setCachedAt] = useState(null);
  // Expedientes vencidos / por vencer de la cartera (customer_id -> estado).
  const [infoDue, setInfoDue] = useState(() => new Map());

  const canLogVisit = session?.permissions?.includes("cobranza.gestionar");
  const canRestructure = canRequestRestructure(session);

  // Búsqueda con pausa (auditoría run-2): cada letra recargaba la cartera
  // completa desde el servidor. Se espera a que deje de escribir, y una
  // respuesta vieja no pisa a la más nueva.
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(t);
  }, [search]);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      setLoading(true);
      setError("");
      const q = debouncedSearch.trim();
      // La ruta propia conserva su clave (la usa el cobro sin señal); el
      // equipo y cada gestor se guardan aparte.
      const cacheKey = scope === "mine" ? `${session.user.id}:portfolio` : `${session.user.id}:portfolio:${scope}`;
      const collectorParam = scope === "mine" ? undefined : scope;
      let res;
      let stamp = null;
      if (!q) {
        // Cartera completa: se guarda para poder verla sin señal.
        const r = await cachedFetch(cacheKey, () => getAssignedLoans(session.token, { collector_id: collectorParam }));
        res = r.data;
        stamp = r.cachedAt;
      } else {
        try {
          res = await getAssignedLoans(session.token, { search: q, collector_id: collectorParam });
        } catch (e) {
          if (!isNetworkError(e)) throw e;
          // Sin señal: se busca dentro de la última cartera guardada.
          const cached = await readCache(cacheKey);
          if (!cached) throw e;
          const ql = q.toLowerCase();
          res = {
            ...cached.data,
            data: (cached.data?.data || []).filter((l) =>
              [l.customer_name, l.credit_code, l.customer_identification].some((v) =>
                String(v || "").toLowerCase().includes(ql),
              ),
            ),
          };
          stamp = cached.cachedAt;
        }
      }
      if (seq !== loadSeq.current) return;
      setLoans(res?.data || []);
      setCuotaConMora(Boolean(res?.cuota_del_dia_incluye_mora));
      setMessage(res?.message || "");
      setCachedAt(stamp);
      // Expedientes por actualizar (solo alerta): si falla, la cartera igual se muestra.
      cachedFetch(`${session.user.id}:infoDue`, () => getInfoUpdatesDue(session.token))
        .then((r) => {
          const list = r?.data?.policy?.active ? r?.data?.data || [] : [];
          setInfoDue(new Map(list.map((x) => [Number(x.customer_id), x.status])));
        })
        .catch(() => {});
    } catch (e) {
      if (seq === loadSeq.current) setError(e?.message ?? "Error cargando tu cartera");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [session.token, session.user.id, debouncedSearch, scope]);

  useFocusEffect(useCallback(() => { setManagedIds(new Set()); load(); }, [load]));

  // Toma la ubicación actual (con respaldo a la última conocida). Si no hay
  // permiso o GPS, vuelve al orden por mora y avisa.
  const locate = async () => {
    setLocating(true);
    setLocError("");
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") throw new Error("Permití el acceso a la ubicación para ordenar por cercanía.");
      let pos = null;
      try {
        pos = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 12000)),
        ]);
      } catch {
        pos = await Location.getLastKnownPositionAsync().catch(() => null);
      }
      if (!pos) throw new Error("No se pudo obtener tu ubicación. Revisá que el GPS esté encendido.");
      setMyPos({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch (e) {
      setLocError(e?.message || "No se pudo obtener tu ubicación.");
      setSortMode("mora");
    } finally {
      setLocating(false);
    }
  };

  // Guarda la ubicación ACTUAL del cobrador como la casa o el negocio del cliente.
  // El backend pide el registro completo del cliente en cada PUT, así que se
  // trae primero y solo cambian las coordenadas del lugar elegido.
  const savePlace = async (item, target) => {
    setPlaceBusy(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") throw new Error("Permití el acceso a la ubicación para guardarla.");
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const res = await getCustomer(session.token, item.customer_id);
      const customer = res?.data?.customer;
      if (!customer) throw new Error("No se pudo cargar la ficha del cliente.");
      const location = {
        home_lat: customer.home_lat ?? null,
        home_lng: customer.home_lng ?? null,
        business_lat: customer.business_lat ?? null,
        business_lng: customer.business_lng ?? null,
        [`${target}_lat`]: pos.coords.latitude,
        [`${target}_lng`]: pos.coords.longitude,
      };
      await saveCustomerLocation(session.token, item.customer_id, customer, location);
      // Se refleja en la lista al instante (todos los créditos de ese cliente).
      setLoans((prev) =>
        prev.map((l) =>
          l.customer_id === item.customer_id
            ? { ...l, [`${target}_lat`]: String(pos.coords.latitude), [`${target}_lng`]: String(pos.coords.longitude) }
            : l,
        ),
      );
      setPlaceItem(null);
      Alert.alert("Ubicación guardada", `Quedó guardada la ${target === "home" ? "casa" : "negocio"} de ${item.customer_name || "el cliente"}.`);
    } catch (e) {
      Alert.alert(
        "No se pudo guardar",
        isNetworkError(e) ? "Se necesita conexión para guardar la ubicación de un cliente. Intentá de nuevo cuando tengas señal." : e?.message || "Error al guardar la ubicación",
      );
    } finally {
      setPlaceBusy(false);
    }
  };

  const askSavePlace = (item, target) =>
    confirmAction(
      "Guardar ubicación",
      `¿Guardar tu ubicación actual como la ${target === "home" ? "casa" : "negocio"} de ${item.customer_name || "este cliente"}? Tenés que estar en ese lugar.`,
      () => savePlace(item, target),
    );

  const chooseSort = (mode) => {
    setSortMode(mode);
    if (mode === "near" || mode === "route") locate();
  };

  // Filtros rápidos. "Por visitar hoy" = lo que hoy pide una visita (en mora,
  // cuota que toca hoy, promesa de pago ya cumplida en fecha o seguimiento
  // agendado para hoy o antes) y todavía no se
  // gestionó hoy (ni en el servidor ni en la cola sin conexión).
  const today = todayISO();
  const isManaged = (l) => Number(l.managed_today) === 1 || managedIds.has(l.loan_id);
  const FILTERS = [
    ["all", "Todos", () => true],
    ["mora", "En mora", (l) => isLate(l)],
    ["today", "Cuota hoy", (l) => Number(l.due_today) === 1],
    // El CRÉDITO vence hoy: hoy es su fecha final, la que debería quedar cancelado.
    ["matures", "Vencen hoy", (l) => Number(l.matures_today) === 1],
    // El crédito ya pasó su fecha final y sigue sin cancelarse.
    ["expired", "Vencidos", (l) => Number(l.loan_days_past_due) > 0],
    ["promise", "Con promesa", (l) => !!l.promised_date],
    ["follow", "Seguimiento", (l) => !!l.followup_date && l.followup_date <= today && !isManaged(l)],
    [
      "visit",
      "Por visitar hoy",
      (l) =>
        !isManaged(l) &&
        (isLate(l) ||
          Number(l.due_today) === 1 ||
          Number(l.matures_today) === 1 ||
          Number(l.loan_days_past_due) > 0 ||
          (!!l.promised_date && String(l.promised_date).slice(0, 10) <= today) ||
          (!!l.followup_date && l.followup_date <= today)),
    ],
  ];
  const filterFn = FILTERS.find(([k]) => k === filter)?.[2] || (() => true);
  const filteredLoans = loans.filter(filterFn);

  // Lista a mostrar. "near": por distancia a tu ubicación. "route": en el orden de
  // un recorrido sugerido (vecino más cercano afinado con 2-opt) con el tramo de
  // cada parada. Los clientes sin ubicación guardada van al final.
  const shown = useMemo(() => {
    if ((sortMode !== "near" && sortMode !== "route") || !myPos) return { list: filteredLoans, stats: null };
    const withDest = filteredLoans.map((l) => ({ l, dest: customerDestination(l) }));
    const located = withDest.filter((x) => x.dest);
    const missing = withDest.filter((x) => !x.dest).map((x) => x.l);

    if (sortMode === "near") {
      const list = located
        .map(({ l, dest }) => ({ ...l, _dist: distanceMeters(myPos, dest), _distLabel: dest.label }))
        .sort((a, b) => a._dist - b._dist);
      return { list: [...list, ...missing], stats: null };
    }

    const points = located.map((x) => x.dest);
    const order = planRoute(myPos, points);
    let prev = myPos;
    const list = order.map((idx, k) => {
      const { l, dest } = located[idx];
      const leg = distanceMeters(prev, dest);
      prev = dest;
      return { ...l, _stop: k + 1, _leg: leg, _distLabel: dest.label, _lat: dest.lat, _lng: dest.lng };
    });
    return {
      list: [...list, ...missing],
      stats: { stops: list.length, meters: routeLength(myPos, points, order), missing: missing.length },
    };
  }, [loans, filter, managedIds, sortMode, myPos]);
  const shownLoans = shown.list;

  const openRoute = async () => {
    const stops = shownLoans.filter((l) => l._stop).map((l) => ({ lat: l._lat, lng: l._lng }));
    await openRouteInMaps(myPos, stops);
  };

  const overdueSummary = useMemo(() => {
    const overdue = loans.filter((l) => isLate(l));
    const amount = overdue.reduce(
      (sum, l) => sum + Number(l.overdue_amount || 0),
      0,
    );
    return { count: overdue.length, amount };
  }, [loans]);

  const goToPay = (item) => {
    navigation.navigate("PaymentsHome", {
      prefill: {
        customerId: item.customer_id,
        customerName: item.customer_name,
        customerIdentification: item.customer_identification,
        homeAddress: item.home_address,
        businessAddress: item.business_address,
        cellphone: item.cellphone,
        telephone: item.telephone,
        loanId: item.loan_id,
      },
    });
  };

  // "Contactar": llamar, o mandar un recordatorio de cobro por WhatsApp / SMS
  // con el texto ya escrito (cuotas vencidas y su valor, o la próxima cuota).
  const [contactItem, setContactItem] = useState(null);
  const reminderText = (item) =>
    buildReminderMessage({
      tenantName: session?.tenant?.commercial_name || session?.tenant?.legal_name,
      customerName: item.customer_name,
      loanLabel: item.credit_code || item.loan_id,
      overdueInstallments: item.overdue_installments,
      overdueAmount: item.overdue_amount,
      daysOverdue: item.days_overdue,
      nextAmount: item.installment_amount,
      nextDate: item.next_payment_date,
    });
  const contactAction = (fn) => {
    const item = contactItem;
    setContactItem(null);
    if (item) fn(item);
  };

  const openGestion = async (item) => {
    // Jornada obligatoria (ver tracking/workday.js).
    if (!(await ensureWorkday(session, "gestiones y visitas"))) return;
    gestionRefRef.current = `visit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    setGestionItem(item);
    setGestionForm(emptyGestionForm);
    setGestionError("");
  };

  const closeGestion = () => {
    if (savingGestion) return;
    setGestionItem(null);
  };

  const setFollowup = (loanId, date) =>
    setLoans((prev) => prev.map((l) => (l.loan_id === loanId ? { ...l, followup_date: date || null } : l)));

  const setG = (field, value) => setGestionForm((prev) => ({ ...prev, [field]: value }));

  const saveGestion = async () => {
    if (!gestionItem || savingGestionRef.current) return;
    savingGestionRef.current = true;
    setSavingGestion(true);
    setGestionError("");

    // La ubicación es best-effort: si el cobrador niega el permiso, el GPS
    // está apagado, o tarda demasiado, la gestión se registra igual sin
    // coordenadas -- el backend las compara contra la casa/negocio
    // guardados del cliente para verificar que realmente estuvo ahí, pero
    // esa verificación no puede bloquear el registro en sí.
    let visitLat = null;
    let visitLng = null;
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        // Rápido (2026-11-11): sin señal el GPS puede tardar medio minuto en dar una posición nueva y el cobrador se
        // quedaba esperando al grabar. Primero la última posición conocida si es reciente (el rastreo la mantiene al
        // día); si no, una nueva con tope de 6 s y, de último, la última conocida aunque sea vieja.
        let position = await Location.getLastKnownPositionAsync({ maxAge: 3 * 60 * 1000 }).catch(() => null);
        if (!position) {
          position = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 6000)),
          ]).catch(() => Location.getLastKnownPositionAsync().catch(() => null));
        }
        if (position?.coords) {
          visitLat = position.coords.latitude;
          visitLng = position.coords.longitude;
        }
      }
    } catch {
      // sin ubicación, se sigue igual
    }

    const payload = {
      loan_id: gestionItem.loan_id,
      action_type: gestionForm.action_type,
      action_date: gestionForm.action_date,
      result: gestionForm.result,
      stage: gestionForm.stage,
      notes: gestionForm.notes || undefined,
      promised_amount: gestionForm.promised_amount ? toNumber(gestionForm.promised_amount) : undefined,
      promised_date: gestionForm.promised_date || undefined,
      next_action_date: gestionForm.next_action_date || undefined,
      visit_lat: visitLat,
      visit_lng: visitLng,
      client_reference_id: gestionRefRef.current || undefined,
    };

    // SMS al cliente con la gestión (dueño, 2026-11-10). Sale del celular del
    // cobrador, así que funciona también sin datos; nunca bloquea la gestión.
    const item = gestionItem;
    const notifyCustomer = async () => {
      const sms = await sendAutoSms({
        token: session.token,
        kind: "VISIT",
        phone: item.cellphone || item.telephone,
        loanId: item.loan_id,
        message: buildShortVisitSms({
          tenantName: session?.tenant?.commercial_name || session?.tenant?.legal_name,
          actionType: payload.action_type,
          result: payload.result,
          actionDate: payload.action_date,
          promisedAmount: payload.promised_amount,
          promisedDate: payload.promised_date,
          overdueAmount: item.overdue_amount,
          loanLabel: item.credit_code || item.loan_id,
        }),
      });
      return sms.state === "failed" ? `No se envió el SMS al cliente: ${sms.error}` : "";
    };

    try {
      // Sin conexión no se intenta el envío (esperaba el tiempo de la red antes de guardarla en el equipo); con una
      // señal que no responde se espera máximo 15 s. Si el envío sí llegó, client_reference_id evita duplicarla.
      if (!(await isConnected().catch(() => true))) throw new TypeError("Sin conexión");
      await Promise.race([
        logVisit(session.token, payload),
        new Promise((_, reject) => setTimeout(() => reject(new TypeError("Network request timed out")), 15000)),
      ]);
      setFollowup(gestionItem.loan_id, payload.next_action_date);
      setManagedIds((prev) => new Set(prev).add(gestionItem.loan_id));
      setGestionItem(null);
      // Sin esperar: el envío puede tardar hasta 20 s en confirmarse.
      notifyCustomer().then((problem) => problem && Alert.alert("Gestión registrada", problem));
    } catch (e) {
      if (isNetworkError(e)) {
        try {
          await enqueue({
            type: "VISIT",
            label: `${ACTION_TYPES.find(([k]) => k === payload.action_type)?.[1] || "Gestión"} — ${gestionItem.customer_name || "cliente"}`,
            payload,
          });
          refreshPendingCount();
          setFollowup(gestionItem.loan_id, payload.next_action_date);
          setManagedIds((prev) => new Set(prev).add(gestionItem.loan_id));
          setGestionItem(null);
          Alert.alert("Sin conexión", "La gestión se guardó en el equipo y se registrará sola cuando vuelva la señal.");
          notifyCustomer().then((problem) => problem && Alert.alert("Gestión guardada", problem));
        } catch (queueErr) {
          setGestionError(queueErr?.message ?? "No se pudo guardar la gestión para registrarla después");
        }
        return;
      }
      setGestionError(e?.message ?? "No se pudo registrar la gestión");
    } finally {
      savingGestionRef.current = false;
      setSavingGestion(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.headerRow}>
        <IconButton icon="arrow-left" onPress={() => navigation.goBack()} />
        <Text variant="headlineSmall" style={styles.title}>{scopeName ? `Cartera · ${scopeName}` : "Mi cartera"}</Text>
      </View>
      {canSeeTeam && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.chipRow, { paddingLeft: SPACING.lg, paddingBottom: SPACING.xs }]}
          keyboardShouldPersistTaps="handled"
        >
          {[
            ...(ownCollectorId ? [["mine", "Mi ruta", "account-outline"]] : []),
            ["team", "Todo mi equipo", "account-group-outline"],
            ...teamCollectors.map((c) => [String(c.id), c.name, "account-tie-outline"]),
          ].map(([key, label, icon]) => (
            <Chip
              key={key}
              compact
              icon={icon}
              selected={String(scope) === key}
              showSelectedCheck={false}
              onPress={() => {
                if (String(scope) === key) return;
                setLoans([]);
                setScope(key);
              }}
              style={{ backgroundColor: String(scope) === key ? COLORS.primarySoft : COLORS.card }}
            >
              {label}
            </Chip>
          ))}
        </ScrollView>
      )}
      <Text style={styles.sub}>
        {loans.length} cliente{loans.length === 1 ? "" : "s"} asignado{loans.length === 1 ? "" : "s"}
        {overdueSummary.count > 0 ? ` · ${overdueSummary.count} en mora (${money(overdueSummary.amount)})` : ""}
      </Text>

      <View style={styles.searchWrap}>
        <TextInput
          mode="outlined"
          placeholder="Buscar por nombre, cédula o # de crédito"
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={load}
          autoCapitalize="none"
          style={{ backgroundColor: COLORS.card }}
          outlineStyle={{ borderRadius: RADIUS.md }}
          left={<TextInput.Icon icon="magnify" />}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipRowWrap}
          contentContainerStyle={[styles.chipRow, { paddingLeft: SPACING.lg }]}
          keyboardShouldPersistTaps="handled"
        >
          <Chip
            compact
            icon="alert-circle-outline"
            selected={sortMode === "mora"}
            showSelectedCheck={false}
            onPress={() => chooseSort("mora")}
            style={{ backgroundColor: sortMode === "mora" ? COLORS.primarySoft : COLORS.card }}
          >
            Por mora
          </Chip>
          <Chip
            compact
            icon={locating ? "crosshairs-gps" : "map-marker-radius-outline"}
            selected={sortMode === "near"}
            showSelectedCheck={false}
            onPress={() => chooseSort("near")}
            style={{ backgroundColor: sortMode === "near" ? COLORS.primarySoft : COLORS.card }}
          >
            {locating && sortMode === "near" ? "Ubicándote…" : "Más cerca"}
          </Chip>
          <Chip
            compact
            icon="map-marker-path"
            selected={sortMode === "route"}
            showSelectedCheck={false}
            onPress={() => chooseSort("route")}
            style={{ backgroundColor: sortMode === "route" ? COLORS.primarySoft : COLORS.card }}
          >
            {locating && sortMode === "route" ? "Ubicándote…" : "Ruta"}
          </Chip>
        </ScrollView>
        {sortMode === "route" && myPos && !locating && shown.stats && (
          <View style={{ marginTop: SPACING.xs, gap: SPACING.xs }}>
            <Text style={{ color: COLORS.muted, fontSize: 14 }}>
              {shown.stats.stops === 0
                ? "Ningún cliente de este filtro tiene ubicación guardada."
                : `${shown.stats.stops} parada${shown.stats.stops === 1 ? "" : "s"} · ≈ ${formatDistance(shown.stats.meters)} en línea recta${
                    shown.stats.missing > 0 ? ` · ${shown.stats.missing} sin ubicación al final` : ""
                  }`}
            </Text>
            {shown.stats.stops > 0 && (
              <Button mode="contained" icon="google-maps" onPress={openRoute} style={{ borderRadius: RADIUS.md }}>
                {shown.stats.stops > MAPS_MAX_STOPS ? `Abrir las primeras ${MAPS_MAX_STOPS} paradas en Maps` : "Abrir ruta en Google Maps"}
              </Button>
            )}
          </View>
        )}
        {sortMode === "near" && myPos && !locating && (
          <Text style={{ color: COLORS.muted, fontSize: 13, marginTop: SPACING.xs }}>
            Distancia en línea recta desde tu ubicación. Tocá «Más cerca» para actualizarla.
          </Text>
        )}
        {!!locError && <Text style={{ color: COLORS.danger, fontSize: 14, marginTop: SPACING.xs }}>{locError}</Text>}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipRowWrap}
          contentContainerStyle={[styles.chipRow, { paddingLeft: SPACING.lg }]}
          keyboardShouldPersistTaps="handled"
        >
          {FILTERS.map(([key, label, fn]) => (
            <Chip
              key={key}
              compact
              selected={filter === key}
              showSelectedCheck={false}
              onPress={() => setFilter(key)}
              style={{ backgroundColor: filter === key ? COLORS.primarySoft : COLORS.card }}
            >
              {`${label} (${loans.filter(fn).length})`}
            </Chip>
          ))}
        </ScrollView>
      </View>

      <View style={{ marginHorizontal: SPACING.lg }}>
        <OfflineNotice cachedAt={cachedAt} />
      </View>
      <HelperText type="error" visible={!!error} style={{ marginHorizontal: SPACING.lg }}>{error}</HelperText>
      {loading && <ActivityIndicator style={{ marginTop: SPACING.lg }} />}

      {!loading && !!message && loans.length === 0 && (
        <Text style={styles.empty}>{message}</Text>
      )}

      {!loading && (
        <FlatList
          data={shownLoans}
          keyExtractor={(item) => String(item.loan_id)}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={!message ? <Text style={styles.empty}>No tenés clientes asignados con estos filtros.</Text> : null}
          renderItem={({ item }) => {
            const inArrears = isLate(item);
            const phone = item.cellphone || item.telephone;
            const managed = managedIds.has(item.loan_id);
            return (
              <Card style={styles.row} onPress={() => navigation.navigate("AccountStatement", { loanId: item.loan_id })}>
                <View style={styles.rowTop}>
                  <Text style={styles.name}>{item.customer_name || "Cliente"}</Text>
                  <View style={styles.rowTags}>
                  {Number(item.matures_today) === 1 && (
                    <Chip compact style={{ backgroundColor: COLORS.dangerSoft }} textStyle={{ color: COLORS.danger, fontWeight: "700" }}>
                      Vence hoy
                    </Chip>
                  )}
                  {Number(item.loan_days_past_due) > 0 && (
                    <Chip compact style={{ backgroundColor: COLORS.dangerSoft }} textStyle={{ color: COLORS.danger, fontWeight: "700" }}>
                      {Number(item.loan_days_past_due) === 1 ? "1 día vencido" : `${Number(item.loan_days_past_due)} días vencidos`}
                    </Chip>
                  )}
                  {Number(item.due_today) === 1 && (
                    <Chip compact style={{ backgroundColor: COLORS.warningSoft }} textStyle={{ color: COLORS.warning, fontWeight: "700" }}>
                      Cuota hoy
                    </Chip>
                  )}
                  {["OVERDUE", "DUE_SOON"].includes(infoDue.get(Number(item.customer_id))) && (
                    <Chip
                      compact
                      icon="file-alert-outline"
                      style={{ backgroundColor: infoDue.get(Number(item.customer_id)) === "OVERDUE" ? COLORS.dangerSoft : COLORS.warningSoft }}
                      textStyle={{ color: infoDue.get(Number(item.customer_id)) === "OVERDUE" ? COLORS.danger : COLORS.warning, fontWeight: "700" }}
                    >
                      {infoDue.get(Number(item.customer_id)) === "OVERDUE" ? "Expediente vencido" : "Expediente por vencer"}
                    </Chip>
                  )}
                  {inArrears ? (
                    <Chip compact style={{ backgroundColor: COLORS.dangerSoft }} textStyle={{ color: COLORS.danger, fontWeight: "700" }}>
                      Mora {Number(item.days_overdue) || 0}d
                    </Chip>
                  ) : (
                    <Chip compact style={{ backgroundColor: COLORS.successSoft }} textStyle={{ color: COLORS.success, fontWeight: "700" }}>
                      Al día
                    </Chip>
                  )}
                  </View>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                  {!!item.customer_code && <Text style={styles.muted}>Código: {item.customer_code} · </Text>}
                  <CopyableId label="Cédula: " value={item.customer_identification} textStyle={styles.muted} />
                  <Text style={styles.muted}> · Crédito #{item.credit_code || item.loan_id}</Text>
                </View>
                {scope !== "mine" && !!item.collector_name && (
                  <Text style={styles.muted}>Gestor: {item.collector_name}</Text>
                )}
                <AddressLines customer={item} />
                {(sortMode === "near" || sortMode === "route") && myPos && (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 }}>
                    <MaterialCommunityIcons
                      name={item._stop && item._stop <= 9 ? `numeric-${item._stop}-circle-outline` : "map-marker-distance"}
                      size={14}
                      color={item._dist != null || item._stop ? COLORS.primary : COLORS.muted}
                    />
                    <Text style={{ color: item._dist != null || item._stop ? COLORS.primary : COLORS.muted, fontSize: 14, fontWeight: "700" }}>
                      {item._stop
                        ? `Parada ${item._stop} · a ${formatDistance(item._leg)} ${item._stop === 1 ? "de tu ubicación" : "de la parada anterior"} (${item._distLabel})`
                        : item._dist != null
                          ? `a ${formatDistance(item._dist)} (${item._distLabel})`
                          : "Sin ubicación guardada"}
                    </Text>
                  </View>
                )}
                {!!item.promised_date && (
                  <Text style={{ color: String(item.promised_date).slice(0, 10) < today ? COLORS.danger : COLORS.primary, fontSize: 14, fontWeight: "700", marginTop: 2 }}>
                    Promesa: {item.promised_amount != null ? `${money(item.promised_amount)} ` : ""}para el {String(item.promised_date).slice(0, 10)}
                    {String(item.promised_date).slice(0, 10) < today ? " (vencida)" : String(item.promised_date).slice(0, 10) === today ? " (hoy)" : ""}
                  </Text>
                )}
                {!!item.followup_date && (
                  <Text style={{ color: item.followup_date < today ? COLORS.danger : COLORS.primary, fontSize: 14, fontWeight: "700", marginTop: 2 }}>
                    Volver a visitar: {item.followup_date}
                    {item.followup_date < today ? " (vencida)" : item.followup_date === today ? " (hoy)" : ""}
                  </Text>
                )}
                {canEditCustomer && !customerDestination(item) && (
                  <Button
                    compact
                    mode="text"
                    icon="map-marker-plus-outline"
                    onPress={() => setPlaceItem(item)}
                    style={{ alignSelf: "flex-start", marginLeft: -SPACING.sm }}
                    labelStyle={{ fontSize: 14 }}
                  >
                    Guardar ubicación
                  </Button>
                )}
                {item.loan_amount != null && (
                  <View style={styles.balancesRow}>
                    <View>
                      <Text style={styles.balanceLabel}>Monto</Text>
                      <Text style={styles.balanceValue}>{money(item.loan_amount)}</Text>
                    </View>
                    {!!termLabel(item.loan_term_months) && (
                      <View>
                        <Text style={styles.balanceLabel}>Plazo</Text>
                        <Text style={styles.balanceValue}>{termLabel(item.loan_term_months)}</Text>
                      </View>
                    )}
                    {!!rateLabel(item) && (
                      <View>
                        <Text style={styles.balanceLabel}>Tasa</Text>
                        <Text style={styles.balanceValue}>{rateLabel(item)}</Text>
                      </View>
                    )}
                    {Number(item.loan_total_payable) > 0 && (
                      <View>
                        <Text style={styles.balanceLabel}>Total a pagar</Text>
                        <Text style={styles.balanceValue}>{money(item.loan_total_payable)}</Text>
                      </View>
                    )}
                    {!!item.loan_frequency_name && (
                      <View>
                        <Text style={styles.balanceLabel}>Frecuencia</Text>
                        <Text style={styles.balanceValue}>{item.loan_frequency_name}</Text>
                      </View>
                    )}
                    {!!ymdToDmy(item.loan_disbursement_date) && (
                      <View>
                        <Text style={styles.balanceLabel}>Desembolso</Text>
                        <Text style={styles.balanceValue}>{ymdToDmy(item.loan_disbursement_date)}</Text>
                      </View>
                    )}
                  </View>
                )}
                <View style={styles.balancesRow}>
                  <View>
                    <Text style={styles.balanceLabel}>{cuotaConMora ? "A cobrar hoy" : "Próxima cuota"}</Text>
                    <Text style={styles.balanceValue}>
                      {cuotaConMora
                        ? money(item.due_today_amount)
                        : (item.installment_amount != null ? money(item.installment_amount) : "—")}
                    </Text>
                  </View>
                  <View>
                    <Text style={styles.balanceLabel}>Saldo capital</Text>
                    <Text style={styles.balanceValue}>{money(item.principal_balance)}</Text>
                  </View>
                  <View>
                    <Text style={styles.balanceLabel}>Saldo interés y cargos</Text>
                    <Text style={styles.balanceValue}>{money(item.interest_balance)}</Text>
                  </View>
                  <View>
                    <Text style={styles.balanceLabel}>Saldo total</Text>
                    <Text style={[styles.balanceValue, { color: COLORS.primary }]}>
                      {money(item.display_balance ?? Number(item.principal_balance || 0) + Number(item.interest_balance || 0))}
                    </Text>
                  </View>
                  {!!ymdToDmy(item.loan_due_date) && (
                    <View>
                      <Text style={styles.balanceLabel}>Vencimiento del crédito</Text>
                      <Text style={[styles.balanceValue, Number(item.loan_days_past_due) > 0 && { color: COLORS.danger }]}>
                        {ymdToDmy(item.loan_due_date)}
                      </Text>
                    </View>
                  )}
                </View>
                {inArrears && Number(item.overdue_installments) > 0 && (
                  <View style={styles.overdueRow}>
                    <Text style={styles.overdueText}>
                      {item.overdue_installments} cuota{Number(item.overdue_installments) === 1 ? "" : "s"} en mora
                    </Text>
                    <Text style={styles.overdueAmount}>{money(item.overdue_amount)}</Text>
                  </View>
                )}
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: SPACING.xs }}>
                  <Text style={{ color: COLORS.muted, fontSize: 14, flex: 1 }}>
                    {item.last_payment_date
                      ? `Último pago: ${item.last_payment_date} · ${money(item.last_payment_amount)}`
                      : "Sin pagos registrados"}
                  </Text>
                  {!!item.last_payment_date && (
                    <Button
                      compact
                      mode="text"
                      icon={historyOpen.has(item.loan_id) ? "chevron-up" : "history"}
                      onPress={() => toggleHistory(item.loan_id)}
                      labelStyle={{ fontSize: 14 }}
                    >
                      {historyOpen.has(item.loan_id) ? "Ocultar" : "Ver pagos"}
                    </Button>
                  )}
                </View>
                <Button
                  compact
                  mode="text"
                  icon="cash-check"
                  onPress={() => setPayoffFor(item)}
                  style={{ alignSelf: "flex-start", marginLeft: -SPACING.sm }}
                  labelStyle={{ fontSize: 14 }}
                >
                  Saldo para cancelar hoy
                </Button>
                {historyOpen.has(item.loan_id) && (
                  <View style={{ marginTop: SPACING.xs, gap: 6 }}>
                    {history[item.loan_id]?.loading && <ActivityIndicator size="small" />}
                    {!!history[item.loan_id]?.error && (
                      <Text style={{ color: COLORS.danger, fontSize: 14 }}>{history[item.loan_id].error}</Text>
                    )}
                    {(history[item.loan_id]?.rows || []).map((p) => (
                      <Pressable
                        key={p.id}
                        onPress={() => setReceiptFor(p)}
                        style={{
                          backgroundColor: COLORS.bg,
                          borderRadius: RADIUS.sm,
                          padding: SPACING.sm,
                          borderWidth: 1,
                          borderColor: COLORS.border,
                        }}
                      >
                        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                          <Text style={{ color: COLORS.text, fontWeight: "700", fontSize: 15 }}>{p.payment_date}</Text>
                          <Text style={{ color: COLORS.success, fontWeight: "800", fontSize: 15 }}>{money(p.amount)}</Text>
                        </View>
                        <Text style={{ color: COLORS.muted, fontSize: 13 }}>
                          Recibo {formatReceiptNumber(p.id)} · {p.forma_pago_name || "-"} · Capital {money(p.principal_payment)} · Interés{" "}
                          {money(p.interest_payment)}
                          {p.usd_amount ? ` · US$ ${Number(p.usd_amount).toFixed(2)}` : ""}
                        </Text>
                      </Pressable>
                    ))}
                    {history[item.loan_id]?.total > (history[item.loan_id]?.rows || []).length && (
                      <View>
                        <Text style={{ color: COLORS.muted, fontSize: 13 }}>
                          Mostrando {(history[item.loan_id]?.rows || []).length} de {history[item.loan_id].total} pagos.
                        </Text>
                        <Button
                          compact
                          mode="text"
                          icon="format-list-bulleted"
                          disabled={!!history[item.loan_id]?.loading}
                          onPress={() => showAllHistory(item.loan_id)}
                        >
                          Ver todos los pagos
                        </Button>
                      </View>
                    )}
                  </View>
                )}
                <View style={styles.actionsRow}>
                  <Button compact mode="outlined" icon="cash-fast" onPress={() => goToPay(item)} style={styles.actionBtn} labelStyle={styles.actionBtnLabel}>
                    Pagar
                  </Button>
                  <Button
                    compact
                    mode="outlined"
                    icon="phone-outline"
                    onPress={() => setContactItem(item)}
                    disabled={!phone}
                    style={styles.actionBtn}
                    labelStyle={styles.actionBtnLabel}
                  >
                    Contactar
                  </Button>
                  <Button
                    compact
                    mode="outlined"
                    icon="map-marker-path"
                    onPress={() => openDirections(item)}
                    style={styles.actionBtn}
                    labelStyle={styles.actionBtnLabel}
                  >
                    Ir
                  </Button>
                  {canLogVisit && (
                    <Button
                      compact
                      mode={managed ? "contained" : "outlined"}
                      icon={managed ? "check-circle" : "clipboard-text-outline"}
                      onPress={() => openGestion(item)}
                      style={styles.actionBtn}
                      labelStyle={styles.actionBtnLabel}
                    >
                      {managed ? "Gestionado" : "Gestión"}
                    </Button>
                  )}
                </View>
                {canRestructure && (
                  <Button
                    compact
                    mode="text"
                    icon="swap-horizontal"
                    onPress={() =>
                      navigation.navigate("Restructure", {
                        loanId: item.loan_id,
                        customerName: item.customer_name,
                        creditCode: item.credit_code,
                      })
                    }
                    style={{ alignSelf: "flex-start" }}
                  >
                    Solicitar reestructuración
                  </Button>
                )}
              </Card>
            );
          }}
        />
      )}

      <Portal>
        <Modal
          visible={!!placeItem}
          onDismiss={() => !placeBusy && setPlaceItem(null)}
          contentContainerStyle={{
            backgroundColor: COLORS.card,
            margin: SPACING.lg,
            borderRadius: RADIUS.lg,
            padding: SPACING.lg,
            gap: SPACING.sm,
          }}
        >
          {placeItem && (
            <>
              <Text variant="titleMedium" style={{ fontWeight: "800", color: COLORS.text }}>{placeItem.customer_name}</Text>
              <Text style={{ color: COLORS.muted }}>
                Pará en la puerta del lugar y elegí qué es. Se guarda tu ubicación actual para poder llegar y ordenar la ruta por cercanía.
              </Text>
              <Button mode="contained" icon="home-map-marker" loading={placeBusy} disabled={placeBusy} onPress={() => askSavePlace(placeItem, "home")} style={{ borderRadius: RADIUS.md }}>
                Es su casa
              </Button>
              <Button mode="outlined" icon="store-marker" loading={placeBusy} disabled={placeBusy} onPress={() => askSavePlace(placeItem, "business")} style={{ borderRadius: RADIUS.md }}>
                Es su negocio
              </Button>
              <Button disabled={placeBusy} onPress={() => setPlaceItem(null)}>Cancelar</Button>
            </>
          )}
        </Modal>
        <Modal
          visible={!!contactItem}
          onDismiss={() => setContactItem(null)}
          contentContainerStyle={{
            backgroundColor: COLORS.card,
            margin: SPACING.lg,
            borderRadius: RADIUS.lg,
            padding: SPACING.lg,
            gap: SPACING.sm,
          }}
        >
          {contactItem && (
            <>
              <Text variant="titleMedium" style={{ fontWeight: "800", color: COLORS.text }}>{contactItem.customer_name}</Text>
              <Text style={{ color: COLORS.muted }}>{phoneOf(contactItem)}</Text>
              <Text style={{ color: COLORS.muted, fontSize: 14, marginTop: SPACING.xs }}>{reminderText(contactItem)}</Text>
              <Button mode="contained" icon="phone" onPress={() => contactAction((i) => callPhone(phoneOf(i)))} style={{ borderRadius: RADIUS.md }}>
                Llamar
              </Button>
              <Button mode="outlined" icon="whatsapp" onPress={() => contactAction((i) => openWhatsApp(phoneOf(i), reminderText(i), { kind: "REMINDER", loanId: i.loan_id }))} style={{ borderRadius: RADIUS.md }}>
                Recordatorio por WhatsApp
              </Button>
              <Button mode="outlined" icon="message-text-outline" onPress={() => contactAction((i) => openSms(phoneOf(i), reminderText(i), { kind: "REMINDER", loanId: i.loan_id }))} style={{ borderRadius: RADIUS.md }}>
                Recordatorio por SMS
              </Button>
              <Button onPress={() => setContactItem(null)}>Cancelar</Button>
            </>
          )}
        </Modal>
        <Modal
          visible={!!gestionItem}
          onDismiss={closeGestion}
          contentContainerStyle={gestionModalStyle}
        >
          <KeyboardAwareScroll keyboardShouldPersistTaps="handled">
            <Text variant="titleMedium" style={{ fontWeight: "800", color: COLORS.text }}>
              Gestión de cobro
            </Text>
            <Text style={{ color: COLORS.muted, marginBottom: SPACING.md }}>
              {gestionItem?.customer_name || "Cliente"} — Crédito #{gestionItem?.credit_code || gestionItem?.loan_id}
            </Text>

            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>Tipo</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginBottom: SPACING.md }}>
              {ACTION_TYPES.map(([k, label]) => (
                <Chip
                  key={k}
                  selected={gestionForm.action_type === k}
                  onPress={() => setG("action_type", k)}
                  style={{ backgroundColor: gestionForm.action_type === k ? COLORS.primarySoft : COLORS.bg }}
                >
                  {label}
                </Chip>
              ))}
            </View>

            <Button
              mode="outlined"
              onPress={() => setShowDatePicker(true)}
              icon="calendar"
              style={{ marginBottom: SPACING.md, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
            >
              {gestionForm.action_date}
            </Button>
            <DateWheelPicker
              visible={showDatePicker}
              title="Fecha de la gestión"
              value={gestionForm.action_date}
              minYear={new Date().getFullYear() - 2}
              maxYear={new Date().getFullYear() + 1}
              onCancel={() => setShowDatePicker(false)}
              onConfirm={(iso) => {
                setShowDatePicker(false);
                if (iso) setG("action_date", iso);
              }}
            />

            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>Resultado</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginBottom: SPACING.md }}>
              {RESULTS.map(([k, label]) => (
                <Chip
                  key={k}
                  selected={gestionForm.result === k}
                  onPress={() => setG("result", k)}
                  style={{ backgroundColor: gestionForm.result === k ? COLORS.primarySoft : COLORS.bg }}
                >
                  {label}
                </Chip>
              ))}
            </View>

            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>Etapa</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginBottom: SPACING.md }}>
              {STAGES.map(([k, label]) => (
                <Chip
                  key={k}
                  selected={gestionForm.stage === k}
                  onPress={() => setG("stage", k)}
                  style={{ backgroundColor: gestionForm.stage === k ? COLORS.primarySoft : COLORS.bg }}
                >
                  {label}
                </Chip>
              ))}
            </View>

            <TextInput
              mode="outlined"
              label="Notas"
              value={gestionForm.notes}
              onChangeText={(t) => setG("notes", t)}
              multiline
              numberOfLines={3}
              style={{ backgroundColor: COLORS.card, marginBottom: SPACING.md }}
              outlineStyle={{ borderRadius: RADIUS.md }}
            />

            <Divider style={{ marginBottom: SPACING.md }} />

            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>
              Promesa de pago (opcional)
            </Text>
            <TextInput
              mode="outlined"
              label="Monto prometido"
              value={gestionForm.promised_amount}
              onChangeText={(t) => setG("promised_amount", t)}
              keyboardType="decimal-pad"
              style={{ backgroundColor: COLORS.card, marginBottom: SPACING.sm }}
              outlineStyle={{ borderRadius: RADIUS.md }}
              left={<TextInput.Icon icon="cash" />}
            />
            <Button
              mode="outlined"
              onPress={() => setShowPromiseDatePicker(true)}
              icon="calendar"
              style={{ marginBottom: SPACING.md, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
            >
              {gestionForm.promised_date || "Fecha de promesa"}
            </Button>
            <DateWheelPicker
              visible={showPromiseDatePicker}
              title="Fecha de promesa"
              value={gestionForm.promised_date}
              minYear={new Date().getFullYear() - 1}
              maxYear={new Date().getFullYear() + 2}
              clearable
              onCancel={() => setShowPromiseDatePicker(false)}
              onConfirm={(iso) => {
                setShowPromiseDatePicker(false);
                setG("promised_date", iso || "");
              }}
            />

            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>Volver a visitar</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginBottom: SPACING.xs }}>
              {[["Mañana", 1], ["En 3 días", 3], ["En 1 semana", 7], ["En 2 semanas", 14]].map(([label, days]) => {
                const date = shiftDay(todayISO(), days);
                return (
                  <Chip
                    key={label}
                    selected={gestionForm.next_action_date === date}
                    showSelectedCheck={false}
                    onPress={() => setG("next_action_date", gestionForm.next_action_date === date ? "" : date)}
                    style={{ backgroundColor: gestionForm.next_action_date === date ? COLORS.primarySoft : COLORS.bg }}
                  >
                    {label}
                  </Chip>
                );
              })}
            </View>
            <Text style={{ color: COLORS.muted, fontSize: 14, marginBottom: SPACING.md }}>
              {gestionForm.next_action_date
                ? `Te avisaremos el ${gestionForm.next_action_date}. Tocá la opción otra vez para quitarla.`
                : "Opcional: la app te lo recuerda ese día y lo pone en «Por visitar hoy»."}
            </Text>

            <HelperText type="error" visible={!!gestionError}>{gestionError}</HelperText>

            <Button
              mode="contained"
              onPress={saveGestion}
              loading={savingGestion}
              disabled={savingGestion}
              style={{ borderRadius: RADIUS.md }}
              contentStyle={{ height: 46 }}
              labelStyle={{ fontWeight: "700" }}
            >
              Registrar gestión
            </Button>
          </KeyboardAwareScroll>
        </Modal>
      </Portal>
      <PaymentReceiptModal payment={receiptFor} onDismiss={() => setReceiptFor(null)} />
      <PayoffModal loan={payoffFor} onDismiss={() => setPayoffFor(null)} />
    </SafeAreaView>
  );
}
