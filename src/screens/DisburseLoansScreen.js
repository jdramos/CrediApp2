import React, { useCallback, useContext, useMemo, useRef, useState } from "react";
import { View, StyleSheet, FlatList } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, Card, Button, ActivityIndicator, HelperText, IconButton, Portal, Modal, Chip, Searchbar, TextInput, Switch } from "react-native-paper";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import {
  getLoansToDisburse,
  getDeliveryAgents,
  disburseLoan,
  getLoanDetail,
  getActiveCashRegisters,
  getActiveBankAccounts,
} from "../api/loanApi";
import { getSessionModules } from "../api/financeApi";
import { isNetworkError } from "../api/credimasterClient";
import { confirmAction } from "../utils/confirm";
import { money } from "../utils/format";
import { getCountryProfile } from "../utils/countryProfile";
import { COLORS } from "../theme/colors";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import { withCode } from "../utils/customerLabel";
import KeyboardAwareScroll from "../components/KeyboardAwareScroll";
import useKeyboardModalStyle from "../components/useKeyboardModalStyle";
import DenominationCounter, { countTotal, cleanCounts } from "../components/DenominationCounter";

// «Desembolsar créditos» (dueño 03/12/2026): lo mismo que la web — créditos
// aprobados sin desembolsar; se elige la forma, de dónde sale el dinero (la
// caja o fondo de campo, la cuenta bancaria y el cheque; o solo la forma si la
// empresa no tiene Caja ni Bancos) y quién se lo entrega al cliente. El mismo
// usuario puede elegirse («Yo lo entrego») y confirmar la entrega en «Mis
// entregas pendientes». Necesita señal: el servidor valida el día abierto, el
// turno de caja, el cheque y el cliente.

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

// Módulos opcionales por invitación (igual que el backend): con enabled_modules null no vienen.
const OPT_IN_MODULES = ["purchases", "portfolio_reports"];
export const moduleOn = (modules, key) =>
  modules === null || modules === undefined ? !OPT_IN_MODULES.includes(key) : Array.isArray(modules) && modules.includes(key);

const ymdToDmy = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

// Lo que la app no hace y queda en la web (null = se puede aquí).
export const webOnlyReason = (loan) => {
  if (loan.backdated_disbursement_date) {
    return `Ya entregado el ${ymdToDmy(loan.backdated_disbursement_date)}: se registra en la web («Registrar entrega anterior»).`;
  }
  if (loan.modification_parent_loan_id && !loan.disbursement_method) {
    return "Renovación o reestructuración: se desembolsa en la web (cancela el crédito anterior).";
  }
  return null;
};

// Cajas para desembolsar en efectivo: las de oficina y el fondo de campo del
// responsable de la entrega (register_type CAMPO, custodian_user_id = él).
const isFieldRegister = (r) => r?.register_type === "CAMPO";
export const disbursementRegisters = (registers = [], agentId = null) =>
  registers.filter((r) => !isFieldRegister(r) || (agentId != null && Number(r.custodian_user_id) === Number(agentId)));
const registerLabel = (r) => (isFieldRegister(r) && !/campo/i.test(r.name || "") ? `${r.name} (fondo de campo)` : r?.name || "");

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
  hint: { color: COLORS.muted, fontSize: 12, marginTop: SPACING.xs },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs },
  input: { backgroundColor: COLORS.card, marginTop: SPACING.sm },
});

const SelectChips = ({ options, value, onChange, labelOf, icon }) => (
  <View style={styles.chips}>
    {options.map((o) => {
      const on = String(value ?? "") === String(o.id);
      return (
        <Chip
          key={o.id}
          icon={icon}
          selected={on}
          onPress={() => onChange(o.id)}
          style={{ backgroundColor: on ? COLORS.primarySoft : COLORS.bg }}
        >
          {labelOf(o)}
        </Chip>
      );
    })}
  </View>
);

export default function DisburseLoansScreen() {
  const modalStyle = useKeyboardModalStyle(styles.modal);
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const myId = Number(session?.user?.id);
  const country = useMemo(() => getCountryProfile(session?.tenant), [session?.tenant]);

  const [loans, setLoans] = useState([]);
  const [modules, setModules] = useState(null);
  const [agents, setAgents] = useState([]);
  const [registers, setRegisters] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null); // { text, mine }

  const [active, setActive] = useState(null); // crédito (con detalle) a desembolsar
  const [method, setMethod] = useState("EFECTIVO");
  const [cashRegisterId, setCashRegisterId] = useState(null);
  const [bankAccountId, setBankAccountId] = useState(null);
  const [checkNumber, setCheckNumber] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [countOn, setCountOn] = useState(false);
  const [counts, setCounts] = useState({});
  const [agentId, setAgentId] = useState(null);
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");
  const savingRef = useRef(false);

  const cajaOn = moduleOn(modules, "caja");
  const banksOn = moduleOn(modules, "banks");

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
      const mods = modulesRes?.data?.enabled_modules ?? null;
      setLoans(loansRes?.data || []);
      setModules(mods);
      setAgents(agentsRes?.data || []);
      // Cajas y cuentas solo si la empresa tiene el módulo (sin permiso de verlas, la lista queda vacía y se avisa).
      const [regsRes, banksRes] = await Promise.all([
        moduleOn(mods, "caja") ? getActiveCashRegisters(session.token).catch(() => null) : null,
        moduleOn(mods, "banks") ? getActiveBankAccounts(session.token).catch(() => null) : null,
      ]);
      setRegisters(regsRes?.data || []);
      setBankAccounts(banksRes?.data || []);
    } catch (e) {
      setError(isNetworkError(e) ? "Necesitás señal para ver y desembolsar créditos." : e?.message ?? "Error cargando los créditos aprobados");
    } finally {
      setLoading(false);
    }
  }, [session.token]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const regsForAgent = useMemo(() => disbursementRegisters(registers, agentId), [registers, agentId]);

  const pickAgent = (id) => {
    setAgentId(id);
    // El fondo de campo de otro desembolsador ya no sirve.
    const sel = registers.find((r) => String(r.id) === String(cashRegisterId));
    if (isFieldRegister(sel) && Number(sel.custodian_user_id) !== Number(id)) setCashRegisterId(null);
  };

  const pickBank = (id) => {
    setBankAccountId(id);
    const acc = bankAccounts.find((b) => String(b.id) === String(id));
    if (method === "CHEQUE" && acc) setCheckNumber(acc.next_check_number ? String(acc.next_check_number) : "");
  };

  const pickMethod = (m) => {
    setMethod(m);
    if (m === "CHEQUE") {
      const acc = bankAccounts.find((b) => String(b.id) === String(bankAccountId));
      if (acc && !checkNumber) setCheckNumber(acc.next_check_number ? String(acc.next_check_number) : "");
    }
  };

  const openDisburse = async (item) => {
    setNotice(null);
    setModalError("");
    setMethod("EFECTIVO");
    setBankAccountId(bankAccounts.length === 1 ? bankAccounts[0].id : null);
    setCheckNumber("");
    setBeneficiary("");
    setCountOn(false);
    setCounts({});
    setShowAllAgents(false);
    // Por omisión lo entrega quien desembolsa, si puede entregar.
    const self = agents.some((u) => Number(u.id) === myId) ? myId : null;
    setAgentId(self);
    // Si hay una sola caja para ese responsable, ya queda elegida.
    const regs = disbursementRegisters(registers, self);
    setCashRegisterId(regs.length === 1 ? regs[0].id : null);
    setActive(item);
    try {
      const res = await getLoanDetail(session.token, item.id);
      if (res?.data) setActive((cur) => (cur && cur.id === item.id ? { ...item, ...res.data } : cur));
    } catch {
      // Sin detalle se muestra el monto de la lista; el servidor calcula el neto igual.
    }
  };

  const needsSource = !!active && !active.disbursement_method;
  const usesCaja = needsSource && method === "EFECTIVO" && cajaOn;
  const usesBank = needsSource && method !== "EFECTIVO" && banksOn;

  const submit = async () => {
    if (savingRef.current || !active) return;
    savingRef.current = true;
    try {
      setSaving(true);
      setModalError("");
      const denominations = usesCaja && countOn ? { NIO: cleanCounts(counts) } : undefined;
      await disburseLoan(session.token, active, {
        deliveryAgentId: agentId,
        source: {
          method,
          cashRegisterId: usesCaja ? cashRegisterId : null,
          bankAccountId: usesBank ? bankAccountId : null,
          checkNumber: usesBank && method === "CHEQUE" ? checkNumber.trim() : null,
          beneficiaryName: usesBank && method === "CHEQUE" ? beneficiary.trim() : null,
          denominations,
        },
      });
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
      // La caja lleva inventario de billetes o la empresa exige el conteo: se abre el conteo.
      if (/^(INVENTORY_COUNT_REQUIRED|COUNT_REQUIRED)$/.test(e?.data?.code || "")) setCountOn(true);
      setModalError(isNetworkError(e) ? "Sin señal: no se desembolsó. Intentá de nuevo con señal." : e?.message ?? "No se pudo desembolsar el crédito");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const confirmDisburse = () => {
    if (!agentId) return setModalError("Elegí quién le va a entregar el dinero al cliente.");
    if (usesCaja && !cashRegisterId) return setModalError("Elegí la caja de donde sale el efectivo.");
    if (usesBank && !bankAccountId) return setModalError("Elegí la cuenta bancaria.");
    if (usesBank && method === "CHEQUE" && !checkNumber.trim()) return setModalError("Escribí el número de cheque.");
    const { net } = netBreakdown(active);
    const from = usesCaja
      ? ` desde ${registerLabel(registers.find((r) => String(r.id) === String(cashRegisterId)) || {})}`
      : usesBank
        ? ` desde ${bankAccounts.find((b) => String(b.id) === String(bankAccountId))?.account_alias || "la cuenta"}`
        : "";
    confirmAction(
      "Desembolsar crédito",
      `¿Desembolsar ${money(net)} a ${active?.customer_name}${from}? El crédito queda desembolsado con su plan final.`,
      submit,
      { confirmText: "Desembolsar" },
    );
  };

  const me = agents.find((u) => Number(u.id) === myId);
  const others = agents.filter((u) => Number(u.id) !== myId);
  const shownOthers = showAllAgents || others.length <= 6 ? others : others.filter((u) => Number(u.id) === Number(agentId));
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
            const webOnly = webOnlyReason(item);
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
          <KeyboardAwareScroll style={{ maxHeight: 600 }}>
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

            {needsSource ? (
              <>
                <Text style={styles.label}>Forma de desembolso</Text>
                <SelectChips
                  options={METHODS.map(([id, label]) => ({ id, label }))}
                  value={method}
                  onChange={pickMethod}
                  labelOf={(o) => o.label}
                />
                {cajaOn && !banksOn && method !== "EFECTIVO" && (
                  <Text style={styles.hint}>
                    La empresa no tiene el módulo de Bancos: el {method === "CHEQUE" ? "cheque" : "pago por transferencia"} solo queda registrado como forma de desembolso.
                  </Text>
                )}
              </>
            ) : (
              <Text style={{ color: COLORS.muted, marginTop: SPACING.sm }}>
                Forma: {METHOD_LABEL[active?.disbursement_method] || active?.disbursement_method} (ya registrada)
              </Text>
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
                  onPress={() => pickAgent(myId)}
                  style={{ backgroundColor: Number(agentId) === myId ? COLORS.primarySoft : COLORS.bg }}
                >
                  Yo lo entrego
                </Chip>
              )}
              {shownOthers.map((u) => (
                <Chip
                  key={u.id}
                  selected={Number(agentId) === Number(u.id)}
                  onPress={() => pickAgent(Number(u.id))}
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
              <Text style={styles.hint}>Tu usuario no tiene permiso para entregar desembolsos: elegí a otra persona.</Text>
            )}

            {usesCaja && (
              <>
                <Text style={styles.label}>Caja</Text>
                {regsForAgent.length ? (
                  <SelectChips options={regsForAgent} value={cashRegisterId} onChange={setCashRegisterId} labelOf={registerLabel} icon="cash-register" />
                ) : (
                  <Text style={{ color: COLORS.danger, marginTop: SPACING.xs }}>
                    No hay cajas activas que puedas usar (o tu usuario no tiene permiso para ver Caja).
                  </Text>
                )}
                <Text style={styles.hint}>Si el responsable de la entrega tiene fondo de campo, puede salir de él.</Text>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: SPACING.sm }}>
                  <Text style={{ color: COLORS.text, flex: 1 }}>Contar los billetes que salen de la caja</Text>
                  <Switch value={countOn} onValueChange={setCountOn} />
                </View>
                {countOn && (
                  <View style={{ marginTop: SPACING.xs }}>
                    <DenominationCounter
                      symbol={country.currency.symbol}
                      denominations={country.denominations}
                      counts={counts}
                      onChange={setCounts}
                    />
                    <Text style={[styles.hint, { color: Math.abs(countTotal(counts) - bd.net) < 0.01 ? COLORS.text : COLORS.danger }]}>
                      Contado: {money(countTotal(counts))} · Neto: {money(bd.net)}
                    </Text>
                  </View>
                )}
              </>
            )}

            {usesBank && (
              <>
                <Text style={styles.label}>Cuenta bancaria</Text>
                {bankAccounts.length ? (
                  <SelectChips
                    options={bankAccounts}
                    value={bankAccountId}
                    onChange={pickBank}
                    labelOf={(b) => `${b.account_alias} (${b.currency_symbol || ""} ${Number(b.current_balance || 0).toLocaleString("es-NI")})`}
                    icon="bank-outline"
                  />
                ) : (
                  <Text style={{ color: COLORS.danger, marginTop: SPACING.xs }}>
                    No hay cuentas bancarias activas (o tu usuario no tiene permiso para ver Bancos).
                  </Text>
                )}
                {method === "CHEQUE" && (
                  <>
                    <TextInput
                      mode="outlined"
                      label="Número de cheque"
                      value={checkNumber}
                      onChangeText={setCheckNumber}
                      keyboardType="number-pad"
                      style={styles.input}
                      outlineStyle={{ borderRadius: RADIUS.md }}
                    />
                    <TextInput
                      mode="outlined"
                      label="Beneficiario del cheque (opcional)"
                      placeholder="Vacío = nombre del cliente"
                      value={beneficiary}
                      onChangeText={setBeneficiary}
                      style={styles.input}
                      outlineStyle={{ borderRadius: RADIUS.md }}
                    />
                  </>
                )}
              </>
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
