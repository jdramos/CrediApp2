import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { View, StyleSheet, ScrollView, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, Button, Chip, IconButton, ActivityIndicator } from "react-native-paper";
import { LinearGradient } from "expo-linear-gradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { getAccessibleBranches } from "../api/branchApi";
import { balanceExists, generateDayBalances, getBusinessDayStatus } from "../api/businessDayApi";
import { isNetworkError } from "../api/credimasterClient";
import { confirmAction } from "../utils/confirm";
import { ymdToDmy } from "../utils/date";
import { COLORS, GRADIENTS } from "../theme/colors";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";

// Apertura y cierre del día operativo de cada sucursal desde la app (dueño, 2026-12-02).
// Es lo mismo que «Apertura y cierre del día» de la web: generar el saldo INICIAL abre el día y
// el FINAL lo cierra (el servidor contabiliza y revisa todo). La fecha la decide el servidor: el
// día pendiente de la sucursal. Permisos: dia.ver + balances.generar + dia.aperturar / dia.cerrar
// (el Administrador ya los trae). Necesita señal: no se encola.

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  hero: {
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.lg,
    paddingHorizontal: SPACING.lg,
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
  },
  heroTop: { flexDirection: "row", alignItems: "center", marginLeft: -SPACING.sm },
  heroTitle: { color: COLORS.onGradient, fontWeight: "800", flex: 1 },
  heroSub: { color: COLORS.onGradientMuted, marginTop: 2 },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl, gap: SPACING.md },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.xs,
    ...SHADOW.card,
  },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACING.sm },
  name: { fontWeight: "800", color: COLORS.text, flex: 1 },
  muted: { color: COLORS.muted },
  notice: { borderRadius: RADIUS.md, padding: SPACING.sm },
});

const STATE = {
  OPEN: { label: "Por aperturar", icon: "lock-open-variant-outline", color: COLORS.warning },
  CLOSE: { label: "Abierto", icon: "check-circle-outline", color: COLORS.success },
  NONE: { label: "Cerrado hoy", icon: "lock-outline", color: COLORS.muted },
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default function BranchDayScreen() {
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const perms = session?.permissions || [];
  const canGenerate = perms.includes("balances.generar");
  const canOpen = canGenerate && perms.includes("dia.aperturar");
  const canClose = canGenerate && perms.includes("dia.cerrar");

  const [branches, setBranches] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null); // { id, label } mientras corre una apertura/cierre
  const [result, setResult] = useState({}); // branchId -> { ok, text }
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const loadStatus = useCallback(async (id) => {
    try {
      const s = await getBusinessDayStatus(session.token, id);
      if (alive.current) setStatuses((p) => ({ ...p, [id]: s }));
      return s;
    } catch (e) {
      if (alive.current) setStatuses((p) => ({ ...p, [id]: { error: e?.message || "No se pudo consultar el estado." } }));
      return null;
    }
  }, [session.token]);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const res = await getAccessibleBranches(session.token);
      const arr = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
      if (!alive.current) return;
      setBranches(arr);
      await Promise.all(arr.map((b) => loadStatus(b.id)));
    } catch (e) {
      if (alive.current) setError(e?.message || "No se pudieron cargar las sucursales. Se necesita conexión.");
    } finally {
      if (alive.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [session.token, loadStatus]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Genera el saldo (abre o cierra el día). Si el servidor está ocupado con otras sucursales se
  // reintenta solo; si se corta la conexión a mitad (el cierre puede tardar), se consulta el estado
  // para saber si el servidor llegó a terminarlo.
  const run = async (branch, st) => {
    const isOpen = st.pending_action === "OPEN";
    const balanceType = isOpen ? "INITIAL" : "FINAL";
    setResult((p) => ({ ...p, [branch.id]: null }));
    setBusy({ id: branch.id, label: isOpen ? "Aperturando el día…" : "Cerrando el día…" });
    try {
      let data = null;
      for (let attempt = 0; ; attempt += 1) {
        try {
          data = await generateDayBalances(session.token, { branchId: branch.id, balanceType, balanceDate: st.pending_date });
          break;
        } catch (e) {
          const busyServer = e?.status === 429 && e?.data?.code === "HEAVY_BUSY";
          if (!busyServer || attempt >= 3) throw e;
          setBusy({ id: branch.id, label: `Servidor ocupado con otras sucursales; reintentando (${attempt + 1} de 3)…` });
          await sleep(8000);
        }
      }
      const ok = isOpen ? data?.day_opened !== false : data?.day_closed !== false;
      const msg = isOpen ? data?.day_open_message : data?.day_close_message;
      setResult((p) => ({
        ...p,
        [branch.id]: ok
          ? { ok: true, text: `Listo: el día ${ymdToDmy(st.pending_date)} quedó ${isOpen ? "abierto" : "cerrado"} (${data?.loans_processed || 0} créditos procesados).` }
          : { ok: false, text: `El saldo se generó, pero el día NO quedó ${isOpen ? "abierto" : "cerrado"}. ${msg || ""}`.trim() },
      }));
    } catch (e) {
      if (isNetworkError(e)) {
        // El servidor pudo seguir trabajando: se revisa el estado unos segundos.
        let done = false;
        for (let i = 0; i < 12 && !done; i += 1) {
          setBusy({ id: branch.id, label: "Se perdió la conexión; verificando si el servidor terminó…" });
          await sleep(10000);
          const s = await loadStatus(branch.id);
          done = !!s && (s.pending_action !== st.pending_action || s.pending_date !== st.pending_date);
        }
        setResult((p) => ({
          ...p,
          [branch.id]: done
            ? { ok: true, text: `Listo: el servidor terminó ${isOpen ? "la apertura" : "el cierre"} del día ${ymdToDmy(st.pending_date)}.` }
            : { ok: false, text: "Se perdió la conexión y el servidor no ha terminado. Revise el estado en unos minutos (o en la web) antes de intentarlo de nuevo." },
        }));
      } else {
        setResult((p) => ({ ...p, [branch.id]: { ok: false, text: e?.message || "No se pudo completar la operación." } }));
      }
    } finally {
      setBusy(null);
      await loadStatus(branch.id);
    }
  };

  const onAction = async (branch, st) => {
    if (busy) return;
    const isOpen = st.pending_action === "OPEN";
    const date = ymdToDmy(st.pending_date);
    let regenerate = false;
    try {
      const ex = await balanceExists(session.token, branch.id, isOpen ? "INITIAL" : "FINAL", st.pending_date);
      regenerate = !!ex?.exists;
    } catch (_) {
      regenerate = false; // sin permiso balances.ver o sin señal: el servidor valida igual
    }
    const backlog = st.is_backlog && st.days_behind > 0 ? ` Esta sucursal está atrasada ${st.days_behind} día(s): se procesa un día a la vez.` : "";
    confirmAction(
      isOpen ? "Aperturar el día" : "Cerrar el día",
      `${branch.name}: ${isOpen ? "aperturar" : "cerrar"} el día ${date}.${regenerate ? " Ya existe el saldo de ese día; se volverá a generar." : ""}${backlog}\n\n${isOpen ? "Se generará el saldo inicial." : "Se generará el saldo final y se hará la contabilización del cierre."} Puede tardar un par de minutos; no cierre la app.`,
      () => run(branch, st),
      { confirmText: isOpen ? "Aperturar" : "Cerrar día", destructive: !isOpen },
    );
  };

  if (!(perms.includes("dia.ver") && (canOpen || canClose))) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <IconButton icon="arrow-left" onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text variant="titleLarge" style={{ fontWeight: "800", color: COLORS.text }}>Apertura y cierre del día</Text>
        </View>
        <Text style={{ padding: SPACING.lg, color: COLORS.muted }}>Su usuario no tiene permiso para aperturar o cerrar el día de las sucursales.</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <LinearGradient colors={GRADIENTS.dark} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <View style={styles.heroTop}>
          <IconButton icon="arrow-left" iconColor={COLORS.onGradient} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text variant="titleLarge" style={styles.heroTitle}>Apertura y cierre del día</Text>
        </View>
        <Text style={styles.heroSub}>Cada sucursal tiene su propio día operativo</Text>
      </LinearGradient>

      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}>
        {loading && !branches.length ? <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} /> : null}
        {!!error && <Text style={{ color: COLORS.danger }}>{error}</Text>}
        {!loading && !error && !branches.length && <Text style={styles.muted}>No tiene sucursales asignadas.</Text>}

        {branches.map((b) => {
          const st = statuses[b.id];
          const meta = STATE[st?.pending_action];
          const mine = busy?.id === b.id;
          const allowed = st?.pending_action === "OPEN" ? canOpen : st?.pending_action === "CLOSE" ? canClose : false;
          const res = result[b.id];
          return (
            <View key={b.id} style={styles.card}>
              <View style={styles.head}>
                <Text variant="titleMedium" style={styles.name}>{b.name}</Text>
                {meta && (
                  <Chip compact icon={() => <MaterialCommunityIcons name={meta.icon} size={16} color={meta.color} />} textStyle={{ color: meta.color, fontWeight: "700" }}>
                    {meta.label}
                  </Chip>
                )}
              </View>
              {!st ? (
                <ActivityIndicator style={{ alignSelf: "flex-start" }} />
              ) : st.error ? (
                <Text style={{ color: COLORS.danger }}>{st.error}</Text>
              ) : (
                <>
                  {st.pending_action === "NONE" ? (
                    <Text style={styles.muted}>El día {ymdToDmy(st.pending_date)} ya está cerrado. El siguiente se puede aperturar a partir de su fecha.</Text>
                  ) : (
                    <Text style={styles.muted}>
                      {st.pending_action === "OPEN" ? "Día por aperturar" : "Día abierto, por cerrar"}: {ymdToDmy(st.pending_date)}
                      {st.last_closed?.business_date ? ` · Último cierre: ${ymdToDmy(st.last_closed.business_date)}` : ""}
                    </Text>
                  )}
                  {st.is_backlog && st.days_behind > 0 && (
                    <View style={[styles.notice, { backgroundColor: COLORS.warningSoft }]}>
                      <Text style={{ color: COLORS.text }}>Sucursal atrasada {st.days_behind} día(s): hay que ponerla al día un día a la vez.</Text>
                    </View>
                  )}
                  {mine && (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.xs }}>
                      <ActivityIndicator size="small" />
                      <Text style={[styles.muted, { flex: 1 }]}>{busy.label}</Text>
                    </View>
                  )}
                  {!!res && (
                    <View style={[styles.notice, { backgroundColor: res.ok ? COLORS.successSoft : COLORS.dangerSoft }]}>
                      <Text style={{ color: COLORS.text }}>{res.text}</Text>
                    </View>
                  )}
                  {(st.pending_action === "OPEN" || st.pending_action === "CLOSE") && allowed && (
                    <Button
                      mode="contained"
                      icon={st.pending_action === "OPEN" ? "lock-open-variant-outline" : "lock-outline"}
                      onPress={() => onAction(b, st)}
                      disabled={!!busy}
                      loading={mine}
                      style={{ borderRadius: RADIUS.md, marginTop: SPACING.xs }}
                      contentStyle={{ height: 46 }}
                    >
                      {st.pending_action === "OPEN" ? "Aperturar el día" : "Cerrar el día"}
                    </Button>
                  )}
                  {(st.pending_action === "OPEN" || st.pending_action === "CLOSE") && !allowed && (
                    <Text style={styles.muted}>Su usuario no tiene permiso para {st.pending_action === "OPEN" ? "aperturar" : "cerrar"} el día.</Text>
                  )}
                </>
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
