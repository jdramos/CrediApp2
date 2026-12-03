import React, { useCallback, useContext, useMemo, useRef, useState } from "react";
import { View, StyleSheet, FlatList } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, Card, Button, ActivityIndicator, HelperText, IconButton, Portal, Modal, Chip, Searchbar } from "react-native-paper";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { getLoansToDisburse, getDeliveryAgents, disburseLoan, getLoanDetail } from "../api/loanApi";
import { getSessionModules } from "../api/financeApi";
import { isNetworkError } from "../api/credimasterClient";
import { confirmAction } from "../utils/confirm";
import { money } from "../utils/format";
import { COLORS } from "../theme/colors";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import { withCode } from "../utils/customerLabel";
import KeyboardAwareScroll from "../components/KeyboardAwareScroll";
import useKeyboardModalStyle from "../components/useKeyboardModalStyle";

// «Desembolsar créditos» (dueño 03/12/2026): lo mismo que el botón de la
// billetera en la lista de créditos de la web (LoanListDataTable): créditos
// aprobados sin desembolsar; se elige la forma (si la empresa no tiene Caja ni
// Bancos) y quién le entrega el dinero al cliente — el mismo usuario puede
// elegirse y después confirmar la entrega en «Mis entregas pendientes».
// Necesita señal: el servidor valida el día abierto, la remesa y el cliente.

const norm = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const METHODS = [
  ["EFECTIVO", "Efectivo"],
  ["TRANSFERENCIA", "Transferencia"],
  ["CHEQUE", "Cheque"],
];
const METHOD_LABEL = Object.fromEntries(METHODS);

const ymdToDmy = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

// Sin Caja ni Bancos (paquete Cartera y Cobranza) se desembolsa directo,
// eligiendo solo la forma. enabled_modules null = todos los módulos.
export const isDirectDisbursement = (modules) =>
  Array.isArray(modules) && !modules.includes("caja") && !modules.includes("banks");

// Lo que la app no puede hacer y hay que hacer en la web (null = se puede aquí).
export const webOnlyReason = (loan, direct) => {
  if (loan.backdated_disbursement_date) {
    return `Ya entregado el ${ymdToDmy(loan.backdated_disbursement_date)}: se registra en la web («Registrar entrega anterior»).`;
  }
  if (loan.modification_parent_loan_id && !loan.disbursement_method) {
    return "Renovación o reestructuración: se desembolsa en la web (cancela el crédito anterior).";
  }
  if (!direct && !loan.disbursement_method) {
    return "Falta elegir la forma de desembolso (Caja o Bancos) en la web.";
  }
  return null;
};

// Neto a entregar, igual que el diálogo de la web: monto aprobado menos la
// deducción y el seguro que se cobra al desembolsar.
const netBreakdown = (loan) => {
  const gross = Number(loan?.approved_amount || loan?.amount || 0);
  const deduction = Number(loan?.approved_deduction ?? loan?.deduction ?? 0);
  const upfront =
    String(loan?.insurance_charge_mode || "").toUpperCase() === "DESEMBOLSO" ? Number(loan?.insurance_upfront || 0) : 0;
  return { gross, deduction, upfront, net: gross - deduction - upfront };
};

const agentLabel = (u) => (u.full_name ? `${u.full_name} (${u.user_name})` : u.user_name || "");

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  headerRow: { flexDirection: "row", alignItems: "center", paddingRight: SPACING.lg },
  title: { fontWeight: "800", color: COLORS.text, flex: 1 },
  sub: { color: COLORS.muted, marginTop: 2, paddingHorizontal: SPACING.lg, marginBottom: SPACING.sm },
  listContent: { padding: SPACING.lg, paddingTop: 0, paddingBottom: SPACING.xl, gap: SPACING.sm },
  row: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    ...SHADOW.card,
  },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  name: { fontWeight: "700", color: COLORS.text, flex: 1 },
  amount: { fontWeight: "800", color: COLORS.primary, fontSize: 16 },
  muted: { color: COLORS.muted, marginTop: 2, fontSize: 12 },
  empty: { textAlign: "center", color: COLORS.muted, marginTop: SPACING.xl, paddingHorizontal: SPACING.xl },
  modal: { backgroundColor: COLORS.card, margin: SPACING.lg, borderRadius: RADIUS.lg, padding: SPACING.md },
  label: { color: COLORS.text, fontWeight: "700", marginTop: SPACING.md },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs },
});

export default function DisburseLoansScreen() {
  const modalStyle = useKeyboardModalStyle(styles.modal);
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const myId = Number(session?.user?.id);

  const [loans, setLoans] = useState([]);
  const [direct, setDirect] = useState(false);
  const [agents, setAgents] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null); // { text, mine }

  const [active, setActive] = useState(null); // crédito (con detalle) a desembolsar
  const [method, setMethod] = useState("EFECTIVO");
  const [agentId, setAgentId] = useState(null);
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");
  const savingRef = useRef(false);

  const visibleLoans = useMemo(() => {
    const words = norm(search).split(/\s+/).filter(Boolean);
    if (!words.length) return loans;
    return loans.filter((l) => {
      const hay = norm([l.customer_name, l.customer_code, l.customer_identification, l.credit_code, l.id].join(" "));
      return words.every((w) => hay.includes(w));
    });
  }, [loans, search]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const [loansRes, modulesRes, agentsRes] = await Promise.all([
        getLoansToDisburse(session.token),
        getSessionModules(session.token).catch(() => null),
        getDeliveryAgents(session.token).catch(() => null),
      ]);
      setLoans(loansRes?.data || []);
      setDirect(isDirectDisbursement(modulesRes?.data?.enabled_modules ?? null));
      setAgents(agentsRes?.data || []);
    } catch (e) {
      setError(isNetworkError(e) ? "Necesitás señal para ver y desembolsar créditos." : e?.message ?? "Error cargando los créditos aprobados");
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const openDisburse = async (item) => {
    setNotice(null);
    setModalError("");
    setMethod("EFECTIVO");
    setShowAllAgents(false);
    // Por omisión lo entrega quien desembolsa, si puede entregar.
    setAgentId(agents.some((u) => Number(u.id) === myId) ? myId : null);
    setActive(item);
    try {
      const res = await getLoanDetail(session.token, item.id);
      if (res?.data) setActive((cur) => (cur && cur.id === item.id ? { ...item, ...res.data } : cur));
    } catch {
      // Sin detalle se muestra el monto de la lista; el servidor calcula el neto igual.
    }
  };

  const submit = async () => {
    if (savingRef.current || !active) return;
    savingRef.current = true;
    try {
      setSaving(true);
      setModalError("");
      await disburseLoan(session.token, active, { method, deliveryAgentId: agentId, direct });
      const mine = Number(agentId) === myId;
      setNotice({
        mine,
        text: mine
          ? `Crédito de ${active.customer_name} desembolsado. Ya está en tus entregas pendientes.`
          : `Crédito de ${active.customer_name} desembolsado. Le aparece a ${agentLabel(agents.find((u) => Number(u.id) === Number(agentId)) || {})} para entregar.`,
      });
      setActive(null);
      load();
    } catch (e) {
      setModalError(isNetworkError(e) ? "Sin señal: no se desembolsó. Intentá de nuevo con señal." : e?.message ?? "No se pudo desembolsar el crédito");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const confirmDisburse = () => {
    if (!agentId) {
      setModalError("Elegí quién le va a entregar el dinero al cliente.");
      return;
    }
    const { net } = netBreakdown(active);
    confirmAction(
      "Desembolsar crédito",
      `¿Desembolsar ${money(net)} a ${active?.customer_name}? El crédito queda desembolsado con su plan final.`,
      submit,
      { confirmText: "Desembolsar" },
    );
  };

  const me = agents.find((u) => Number(u.id) === myId);
  const others = agents.filter((u) => Number(u.id) !== myId);
  const shownOthers = showAllAgents || others.length <= 6 ? others : others.filter((u) => Number(u.id) === Number(agentId));
  const needsMethod = !!active && direct && !active.disbursement_method;
  const bd = netBreakdown(active);

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.headerRow}>
        <IconButton icon="arrow-left" onPress={() => navigation.goBack()} />
        <Text variant="headlineSmall" style={styles.title}>Desembolsar créditos</Text>
        <IconButton icon="refresh" onPress={load} disabled={loading} />
      </View>
      <Text style={styles.sub}>Créditos aprobados que faltan desembolsar</Text>

      <HelperText type="error" visible={!!error} style={{ marginHorizontal: SPACING.lg }}>{error}</HelperText>
      {!!notice && (
        <Card style={{ marginHorizontal: SPACING.lg, marginBottom: SPACING.sm, padding: SPACING.md, backgroundColor: COLORS.primarySoft }}>
          <Text style={{ color: COLORS.text }}>{notice.text}</Text>
          {notice.mine && (
            <Button
              mode="contained"
              compact
              icon="truck-delivery-outline"
              onPress={() => navigation.navigate("PendingDeliveries")}
              style={{ borderRadius: RADIUS.md, alignSelf: "flex-start", marginTop: SPACING.sm }}
            >
              Ir a entregar
            </Button>
          )}
        </Card>
      )}
      {!loading && loans.length > 0 && (
        <Searchbar
          placeholder="Buscar por nombre, cédula o crédito"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          autoCapitalize="none"
          style={{ marginHorizontal: SPACING.lg, marginBottom: SPACING.sm, backgroundColor: COLORS.card, borderRadius: RADIUS.md }}
          inputStyle={{ minHeight: 0 }}
        />
      )}
      {loading && <ActivityIndicator style={{ marginTop: SPACING.lg }} />}

      {!loading && (
        <FlatList
          data={visibleLoans}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <Text style={styles.empty}>
              {loans.length && search.trim() ? "Ningún crédito coincide con la búsqueda." : "No hay créditos aprobados pendientes de desembolsar."}
            </Text>
          }
          renderItem={({ item }) => {
            const webOnly = webOnlyReason(item, direct);
            return (
              <Card style={styles.row}>
                <View style={styles.rowTop}>
                  <Text style={styles.name}>{withCode(item.customer_name, item.customer_code)}</Text>
                  <Text style={styles.amount}>{money(item.approved_amount || item.amount)}</Text>
                </View>
                <Text style={styles.muted}>
                  Crédito #{item.credit_code || item.id}
                  {item.branch_name ? ` · ${item.branch_name}` : ""}
                  {item.approval_date ? ` · Aprobado ${ymdToDmy(item.approval_date)}` : ""}
                </Text>
                {!!item.collector_name && <Text style={styles.muted}>Gestor: {item.collector_name}</Text>}
                {!!webOnly && <Text style={{ color: COLORS.warning, fontWeight: "700", marginTop: 2 }}>{webOnly}</Text>}
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: SPACING.xs }}>
                  {item.disbursement_method ? (
                    <Chip compact style={{ backgroundColor: COLORS.primarySoft }}>
                      {METHOD_LABEL[item.disbursement_method] || item.disbursement_method}
                    </Chip>
                  ) : (
                    <View />
                  )}
                  <Button
                    mode="contained"
                    compact
                    icon="wallet-outline"
                    disabled={!!webOnly}
                    onPress={() => openDisburse(item)}
                    style={{ borderRadius: RADIUS.md }}
                  >
                    Desembolsar
                  </Button>
                </View>
              </Card>
            );
          }}
        />
      )}

      <Portal>
        <Modal visible={!!active} onDismiss={() => !saving && setActive(null)} contentContainerStyle={modalStyle}>
          <KeyboardAwareScroll style={{ maxHeight: 560 }}>
            <Text variant="titleMedium" style={{ fontWeight: "800", color: COLORS.text }}>Desembolsar crédito</Text>
            <Text style={{ color: COLORS.muted, marginTop: 2 }}>
              {withCode(active?.customer_name, active?.customer_code)} · #{active?.credit_code || active?.id}
            </Text>

            <Text style={{ color: COLORS.text, marginTop: SPACING.sm }}>Monto: {money(bd.gross)}</Text>
            {bd.deduction > 0 && <Text style={{ color: COLORS.muted }}>Deducción: - {money(bd.deduction)}</Text>}
            {bd.upfront > 0 && <Text style={{ color: COLORS.muted }}>Seguro: - {money(bd.upfront)}</Text>}
            {(bd.deduction > 0 || bd.upfront > 0) && (
              <Text style={{ color: COLORS.text, fontWeight: "800" }}>Neto a entregar: {money(bd.net)}</Text>
            )}

            {needsMethod ? (
              <>
                <Text style={styles.label}>Forma de desembolso</Text>
                <View style={styles.chips}>
                  {METHODS.map(([code, label]) => (
                    <Chip
                      key={code}
                      selected={method === code}
                      onPress={() => setMethod(code)}
                      style={{ backgroundColor: method === code ? COLORS.primarySoft : COLORS.bg }}
                    >
                      {label}
                    </Chip>
                  ))}
                </View>
              </>
            ) : (
              !!active?.disbursement_method && (
                <Text style={{ color: COLORS.muted, marginTop: SPACING.sm }}>
                  Forma: {METHOD_LABEL[active.disbursement_method] || active.disbursement_method}
                </Text>
              )
            )}

            <Text style={styles.label}>¿Quién le va a entregar el dinero al cliente?</Text>
            {!agents.length && (
              <Text style={{ color: COLORS.danger, marginTop: SPACING.xs }}>
                Ningún usuario tiene permiso para entregar desembolsos.
              </Text>
            )}
            <View style={styles.chips}>
              {!!me && (
                <Chip
                  icon="account-check-outline"
                  selected={Number(agentId) === myId}
                  onPress={() => setAgentId(myId)}
                  style={{ backgroundColor: Number(agentId) === myId ? COLORS.primarySoft : COLORS.bg }}
                >
                  Yo lo entrego
                </Chip>
              )}
              {shownOthers.map((u) => (
                <Chip
                  key={u.id}
                  selected={Number(agentId) === Number(u.id)}
                  onPress={() => setAgentId(Number(u.id))}
                  style={{ backgroundColor: Number(agentId) === Number(u.id) ? COLORS.primarySoft : COLORS.bg }}
                >
                  {agentLabel(u)}
                </Chip>
              ))}
            </View>
            {!showAllAgents && others.length > shownOthers.length && (
              <Button mode="text" compact onPress={() => setShowAllAgents(true)} style={{ alignSelf: "flex-start" }}>
                Ver otros ({others.length})
              </Button>
            )}
            {!me && agents.length > 0 && (
              <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: SPACING.xs }}>
                Tu usuario no tiene permiso para entregar desembolsos: elegí a otra persona.
              </Text>
            )}

            <HelperText type="error" visible={!!modalError}>{modalError}</HelperText>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACING.sm }}>
              <Button onPress={() => setActive(null)} disabled={saving}>Cerrar</Button>
              <Button
                mode="contained"
                icon="wallet-outline"
                loading={saving}
                disabled={saving || !agentId}
                onPress={confirmDisburse}
                style={{ borderRadius: RADIUS.md }}
              >
                Desembolsar
              </Button>
            </View>
          </KeyboardAwareScroll>
        </Modal>
      </Portal>
    </SafeAreaView>
  );
}
