import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { View, ScrollView, RefreshControl, Pressable } from "react-native";
import { Text, Chip, Button, Portal, Modal, TextInput, HelperText, Switch, Searchbar } from "react-native-paper";
import { SessionContext } from "../../auth/SessionContext";
import { getCashRegisters, getCashRegisterStatement, getMovementAccounts, createCashMovement } from "../../api/cajaApi";
import { isNetworkError } from "../../api/credimasterClient";
import { money, toNumber, formatAmountInput } from "../../utils/format";
import { todayISO, shiftDay } from "../../utils/date";
import { confirmAction } from "../../utils/confirm";
import { getCountryProfile } from "../../utils/countryProfile";
import { COLORS } from "../../theme/colors";
import { RADIUS, SPACING } from "../../theme/layout";
import KeyboardAwareScroll from "../../components/KeyboardAwareScroll";
import useKeyboardModalStyle from "../../components/useKeyboardModalStyle";
import DenominationCounter, { countTotal, cleanCounts } from "../../components/DenominationCounter";
import { fin, Loading, ErrorBox } from "./ui";

// Caja (dueño 03/12/2026): saldo de cada caja, sus últimos movimientos y
// registrar ingresos o egresos desde la app — lo mismo que Caja → Movimientos
// de la web (permiso caja.ver para ver; caja.movimientos.registrar para
// registrar). Sin contabilidad va monto + descripción; con contabilidad se
// elige la cuenta contrapartida.

const DAYS_SHOWN = 30;

const dmy = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

const isField = (r) => r?.register_type === "CAMPO";
const registerLabel = (r) => (isField(r) && !/campo/i.test(r.name || "") ? `${r.name} (fondo de campo)` : r?.name || "");

const emptyForm = () => ({ type: "INGRESO", amount: "", description: "", account: null });

export default function CashTab({ accounting = false }) {
  const { session } = useContext(SessionContext);
  const modalStyle = useKeyboardModalStyle({ backgroundColor: COLORS.card, margin: SPACING.lg, borderRadius: RADIUS.lg, padding: SPACING.md });
  const country = useMemo(() => getCountryProfile(session?.tenant), [session?.tenant]);
  const canRegister =
    Number(session?.user?.role_id) === 1 || !!session?.permissions?.includes("caja.movimientos.registrar");

  const [registers, setRegisters] = useState([]);
  const [registerId, setRegisterId] = useState(null);
  const [statement, setStatement] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [countOn, setCountOn] = useState(false);
  const [counts, setCounts] = useState({});
  const [accounts, setAccounts] = useState(null); // null = sin cargar
  const [accountSearch, setAccountSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const savingRef = useRef(false);

  const loadStatement = useCallback(
    async (id) => {
      if (!id) return setStatement(null);
      const today = todayISO();
      const res = await getCashRegisterStatement(session.token, id, { startDate: shiftDay(today, -DAYS_SHOWN), endDate: today });
      setStatement(res?.data || null);
    },
    [session.token],
  );

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const list = (await getCashRegisters(session.token))?.data || [];
        setRegisters(list);
        const id = list.some((r) => r.id === registerId) ? registerId : list[0]?.id ?? null;
        setRegisterId(id);
        await loadStatement(id);
      } catch (e) {
        setError(
          isNetworkError(e)
            ? "Sin señal: no se pudo cargar la caja."
            : e?.status === 403
              ? "Tu empresa no tiene activo el módulo de Caja o tu usuario no tiene acceso."
              : e?.message || "No se pudo cargar la caja.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token, registerId, loadStatement],
  );

  useEffect(() => {
    load();
    // Solo al abrir la pestaña; después, al cambiar de caja o con «deslizar para actualizar».
  }, []);

  const pickRegister = async (id) => {
    setRegisterId(id);
    setNotice("");
    try {
      setStatement(null);
      await loadStatement(id);
    } catch (e) {
      setError(e?.message || "No se pudo cargar el saldo de la caja.");
    }
  };

  const register = registers.find((r) => r.id === registerId) || null;
  const movements = useMemo(() => [...(statement?.movements || [])].reverse(), [statement]);

  const openForm = () => {
    setForm(emptyForm());
    setCountOn(false);
    setCounts({});
    setAccountSearch("");
    setFormError("");
    setOpen(true);
    if (accounting && accounts === null) {
      getMovementAccounts(session.token)
        .then(setAccounts)
        .catch(() => setAccounts([]));
    }
  };

  const amount = countOn ? countTotal(counts) : toNumber(form.amount);
  const isIngreso = form.type === "INGRESO";

  const shownAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    const list = accounts || [];
    const hits = q ? list.filter((a) => `${a.muc_code || ""} ${a.account_name || ""}`.toLowerCase().includes(q)) : list;
    return hits.slice(0, 15);
  }, [accounts, accountSearch]);

  const submit = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      setSaving(true);
      setFormError("");
      const res = await createCashMovement(session.token, {
        registerId,
        type: form.type,
        date: todayISO(),
        description: form.description.trim(),
        amount: Math.round(amount * 100) / 100,
        accountId: accounting ? form.account?.id : null,
        denominations: countOn ? { NIO: cleanCounts(counts) } : undefined,
      });
      setOpen(false);
      setNotice(`${isIngreso ? "Ingreso" : "Egreso"} registrado por ${money(res?.data?.amount ?? amount)}.`);
      await loadStatement(registerId).catch(() => {});
    } catch (e) {
      // La caja lleva inventario de billetes o la empresa exige el conteo: se abre el conteo.
      if (/^(INVENTORY_COUNT_REQUIRED|COUNT_REQUIRED)$/.test(e?.data?.code || "")) setCountOn(true);
      setFormError(isNetworkError(e) ? "Sin señal: no se registró. Intentá de nuevo con señal." : e?.message || "No se pudo registrar el movimiento.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const confirmSave = () => {
    if (!form.description.trim()) return setFormError("Escribí la descripción del movimiento.");
    if (!(amount > 0)) return setFormError(countOn ? "Contá los billetes del movimiento." : "Escribí un monto mayor a 0.");
    if (accounting && !form.account) return setFormError(`Elegí la cuenta ${isIngreso ? "de origen del ingreso" : "del gasto o destino del egreso"}.`);
    confirmAction(
      isIngreso ? "Registrar ingreso" : "Registrar egreso",
      `¿${isIngreso ? "Ingresar" : "Sacar"} ${money(amount)} ${isIngreso ? "a" : "de"} ${registerLabel(register)}?\n${form.description.trim()}`,
      submit,
      { confirmText: "Registrar" },
    );
  };

  if (loading) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={() => load()} />;

  return (
    <>
      <ScrollView
        contentContainerStyle={fin.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
      >
        {!registers.length ? (
          <Text style={[fin.muted, { textAlign: "center", marginTop: SPACING.lg }]}>No hay cajas activas en tus sucursales.</Text>
        ) : (
          <>
            {registers.length > 1 && (
              <View style={fin.chips}>
                {registers.map((r) => (
                  <Chip
                    key={r.id}
                    icon="cash-register"
                    selected={r.id === registerId}
                    onPress={() => pickRegister(r.id)}
                    style={{ backgroundColor: r.id === registerId ? COLORS.primarySoft : COLORS.card }}
                  >
                    {registerLabel(r)}
                  </Chip>
                ))}
              </View>
            )}

            <View style={fin.card}>
              <Text style={fin.muted}>{registerLabel(register)}{register?.branch_name ? ` · ${register.branch_name}` : ""}</Text>
              <Text style={fin.muted}>Saldo actual</Text>
              <Text style={{ color: COLORS.primary, fontWeight: "800", fontSize: 26 }}>
                {statement ? money(statement.closing_balance) : "…"}
              </Text>
              {!!statement && (
                <Text style={fin.muted}>
                  Últimos {DAYS_SHOWN} días: entró {money(statement.total_debit)} · salió {money(statement.total_credit)}
                </Text>
              )}
              {canRegister && (
                <Button mode="contained" icon="swap-vertical" onPress={openForm} style={{ borderRadius: RADIUS.md, marginTop: SPACING.sm }}>
                  Registrar ingreso o egreso
                </Button>
              )}
            </View>

            {!!notice && (
              <View style={[fin.card, { backgroundColor: COLORS.primarySoft }]}>
                <Text style={{ color: COLORS.text }}>{notice}</Text>
              </View>
            )}

            <View style={fin.card}>
              <Text style={fin.title}>Movimientos (últimos {DAYS_SHOWN} días)</Text>
              {!movements.length && <Text style={fin.muted}>Sin movimientos en estos días.</Text>}
              {movements.map((m, i) => {
                const inAmt = Number(m.debit) || 0;
                const outAmt = Number(m.credit) || 0;
                return (
                  <View key={`${m.source_id ?? ""}-${i}`} style={[fin.row, { alignItems: "flex-start", borderTopWidth: i ? 1 : 0, borderTopColor: COLORS.border }]}>
                    <View style={{ flex: 1, paddingRight: SPACING.sm }}>
                      <Text style={{ color: COLORS.text }}>{m.description || m.source_label || "Movimiento"}</Text>
                      <Text style={fin.muted}>
                        {dmy(m.entry_date)}
                        {m.source_label ? ` · ${m.source_label}` : ""}
                        {m.entry_no ? ` · ${m.entry_no}` : ""}
                      </Text>
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text style={{ fontWeight: "700", color: inAmt ? COLORS.success : COLORS.danger }}>
                        {inAmt ? `+ ${money(inAmt)}` : `- ${money(outAmt)}`}
                      </Text>
                      <Text style={fin.muted}>Saldo {money(m.balance)}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        )}
      </ScrollView>

      <Portal>
        <Modal visible={open} onDismiss={() => !saving && setOpen(false)} contentContainerStyle={modalStyle}>
          <KeyboardAwareScroll style={{ maxHeight: 600 }}>
            <Text variant="titleMedium" style={{ fontWeight: "800", color: COLORS.text }}>Movimiento de caja</Text>
            <Text style={fin.muted}>{registerLabel(register)} · {dmy(todayISO())}</Text>

            <View style={[fin.chips, { marginTop: SPACING.sm }]}>
              {[
                ["INGRESO", "Ingreso", "arrow-down-bold-circle-outline"],
                ["EGRESO", "Egreso", "arrow-up-bold-circle-outline"],
              ].map(([key, label, icon]) => (
                <Chip
                  key={key}
                  icon={icon}
                  selected={form.type === key}
                  onPress={() => setForm((f) => ({ ...f, type: key, account: null }))}
                  style={{ backgroundColor: form.type === key ? COLORS.primarySoft : COLORS.bg }}
                >
                  {label}
                </Chip>
              ))}
            </View>

            <TextInput
              mode="outlined"
              label="Descripción"
              placeholder={isIngreso ? "Ej: Aporte de capital" : "Ej: Compra de papelería"}
              value={form.description}
              onChangeText={(t) => setForm((f) => ({ ...f, description: t }))}
              style={{ backgroundColor: COLORS.card, marginTop: SPACING.sm }}
              outlineStyle={{ borderRadius: RADIUS.md }}
            />
            <TextInput
              mode="outlined"
              label={`Monto (${country.currency.symbol})`}
              value={countOn ? formatAmountInput(String(amount)) : form.amount}
              disabled={countOn}
              keyboardType="decimal-pad"
              onChangeText={(t) => setForm((f) => ({ ...f, amount: formatAmountInput(t) }))}
              style={{ backgroundColor: COLORS.card, marginTop: SPACING.sm }}
              outlineStyle={{ borderRadius: RADIUS.md }}
            />

            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: SPACING.sm }}>
              <Text style={{ color: COLORS.text, flex: 1 }}>Contar billetes que {isIngreso ? "entran" : "salen"}</Text>
              <Switch value={countOn} onValueChange={setCountOn} />
            </View>
            {countOn && (
              <View style={{ marginTop: SPACING.xs }}>
                <DenominationCounter symbol={country.currency.symbol} denominations={country.denominations} counts={counts} onChange={setCounts} />
                <Text style={[fin.muted, { marginTop: SPACING.xs }]}>Total contado: {money(countTotal(counts))}</Text>
              </View>
            )}

            {accounting && (
              <>
                <Text style={{ color: COLORS.text, fontWeight: "700", marginTop: SPACING.md }}>
                  Cuenta {isIngreso ? "de origen del ingreso" : "del gasto o destino del egreso"}
                </Text>
                {form.account ? (
                  <Chip icon="check" onClose={() => setForm((f) => ({ ...f, account: null }))} style={{ alignSelf: "flex-start", marginTop: SPACING.xs, backgroundColor: COLORS.primarySoft }}>
                    {form.account.muc_code} · {form.account.account_name}
                  </Chip>
                ) : (
                  <>
                    <Searchbar
                      placeholder="Buscar cuenta por código o nombre"
                      value={accountSearch}
                      onChangeText={setAccountSearch}
                      autoCorrect={false}
                      autoCapitalize="none"
                      style={{ marginTop: SPACING.xs, backgroundColor: COLORS.bg, borderRadius: RADIUS.md }}
                      inputStyle={{ minHeight: 0 }}
                    />
                    {accounts === null && <Text style={fin.muted}>Cargando cuentas…</Text>}
                    {shownAccounts.map((a) => (
                      <Pressable key={a.id} onPress={() => setForm((f) => ({ ...f, account: a }))} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border }}>
                        <Text style={{ color: COLORS.text }}>{a.muc_code} · {a.account_name}</Text>
                      </Pressable>
                    ))}
                    {accounts !== null && !shownAccounts.length && <Text style={fin.muted}>Ninguna cuenta coincide.</Text>}
                  </>
                )}
              </>
            )}

            <HelperText type="error" visible={!!formError}>{formError}</HelperText>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACING.sm }}>
              <Button onPress={() => setOpen(false)} disabled={saving}>Cerrar</Button>
              <Button mode="contained" loading={saving} disabled={saving} onPress={confirmSave} style={{ borderRadius: RADIUS.md }}>
                Registrar
              </Button>
            </View>
          </KeyboardAwareScroll>
        </Modal>
      </Portal>
    </>
  );
}
