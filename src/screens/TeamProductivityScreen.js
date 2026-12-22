import React, { useCallback, useContext, useMemo, useState } from "react";
import { View, StyleSheet, ScrollView, RefreshControl, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, IconButton, Chip, ActivityIndicator, ProgressBar } from "react-native-paper";
import { LinearGradient } from "expo-linear-gradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { getTeamProductivity } from "../api/collectionsApi";
import { getMissingWorkdayToday } from "../api/trackingApi";
import OfflineNotice from "../components/OfflineNotice";
import GoalBreakdown, { breakdownLines } from "../components/GoalBreakdown";
import { cachedFetch } from "../offline/cache";
import { money } from "../utils/format";
import { COLORS, GRADIENTS } from "../theme/colors";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";

const PERIODS = [
  ["today", "Hoy"],
  ["yesterday", "Ayer"],
  ["week", "Semana"],
  ["last_week", "Sem. pasada"],
  ["month", "Mes"],
  ["last_month", "Mes anterior"],
];

// Cómo ver la mora: base (solo capital o capital + interés) y si mora y plazo vencido van separados o combinados.
const BASES = [
  ["capital", "Solo principal"],
  ["total", "Principal + interés"],
];
const VIEWS = [
  ["separate", "Mora y vencido aparte"],
  ["combined", "Mora + vencido"],
];

// Montos de mora de un cobrador (o del total) según lo elegido. «amounts» lo manda el servidor con todo el desglose;
// sin él (servidor viejo) se usan los campos de siempre.
function moraFigures(src, amounts, base, view) {
  if (!amounts) {
    return {
      mora: src.mora_amount ?? src.overdue_amount ?? 0,
      moraLoans: src.loans_in_mora ?? src.loans_overdue ?? 0,
      expired: src.expired_amount ?? null,
      expiredLoans: src.loans_expired ?? 0,
    };
  }
  const cap = base === "capital";
  const mora = cap ? amounts.mora_capital : amounts.mora_total;
  const exp = cap ? amounts.expired_capital : amounts.expired_total;
  if (view === "combined") {
    return { mora: mora + exp, moraLoans: amounts.loans_mora + amounts.loans_expired, expired: null, expiredLoans: 0 };
  }
  return { mora, moraLoans: amounts.loans_mora, expired: exp, expiredLoans: amounts.loans_expired };
}

const SORTS = [
  ["collected", "Cobrado"],
  ["effectiveness", "Meta %"],
  ["portfolio", "Cartera"],
  ["overdue", "Mora"],
  ["expired", "Vencida"],
  ["custody", "Efectivo"],
];

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  hero: {
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xl,
    paddingHorizontal: SPACING.lg,
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
  },
  heroTop: { flexDirection: "row", alignItems: "center", marginLeft: -SPACING.sm },
  heroTitle: { color: COLORS.onGradient, fontWeight: "800", flex: 1 },
  heroLabel: { color: COLORS.onGradientMuted, marginTop: SPACING.sm },
  heroAmount: { color: COLORS.onGradient, fontWeight: "800" },
  heroSub: { color: COLORS.onGradientMuted, marginTop: 2 },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl, gap: SPACING.md },
  periodBar: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, alignItems: "center", paddingHorizontal: SPACING.lg, paddingVertical: SPACING.sm, backgroundColor: COLORS.bg },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, alignItems: "center" },
  chipsLabel: { color: COLORS.muted, fontSize: 12, marginRight: SPACING.xs },
  historyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.primarySoft,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  historyTitle: { color: COLORS.primary, fontWeight: "800" },
  tiles: { flexDirection: "row", gap: SPACING.sm },
  tile: { flex: 1, borderRadius: RADIUS.md, padding: SPACING.md },
  tileLabel: { fontSize: 12, fontWeight: "600" },
  tileValue: { fontWeight: "800", marginTop: 2 },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.xs,
    ...SHADOW.card,
  },
  cardTop: { flexDirection: "row", alignItems: "center", gap: SPACING.sm },
  rank: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rankText: { color: COLORS.primary, fontWeight: "800" },
  name: { color: COLORS.text, fontWeight: "800", flex: 1 },
  muted: { color: COLORS.muted, fontSize: 12 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACING.sm },
  label: { color: COLORS.muted, flexShrink: 1 },
  value: { color: COLORS.text, fontWeight: "700", flexShrink: 1, textAlign: "right" },
  empty: { textAlign: "center", color: COLORS.muted, marginTop: SPACING.xl, paddingHorizontal: SPACING.xl },
  alertBox: {
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.danger,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  alertTitle: { color: COLORS.danger, fontWeight: "800", flex: 1 },
  missingBox: {
    backgroundColor: COLORS.warningSoft,
    borderWidth: 1,
    borderColor: COLORS.warning,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.xs,
  },
  missingTitle: { color: COLORS.warning, fontWeight: "800", flex: 1 },
  missingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACING.sm },
  alertRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, paddingVertical: SPACING.xs },
  alertName: { color: COLORS.text, fontWeight: "700", flex: 1 },
  alertCount: { color: COLORS.danger, fontWeight: "700" },
});

// Chip de selección con estado bien visible: el seleccionado va relleno en el
// color primario con texto blanco y un check; los demás, solo con borde. (El
// estilo "selected" por defecto de Paper apenas cambia el fondo y no se nota.)
function SelectChip({ label, active, onPress }) {
  return (
    <Chip
      mode={active ? "flat" : "outlined"}
      icon={active ? "check" : undefined}
      onPress={onPress}
      style={{ backgroundColor: active ? COLORS.primary : COLORS.card, borderColor: active ? COLORS.primary : COLORS.border }}
      textStyle={{ color: active ? COLORS.onGradient : COLORS.text, fontWeight: active ? "700" : "500" }}
      theme={{ colors: { onSurfaceVariant: active ? COLORS.onGradient : COLORS.muted } }}
    >
      {label}
    </Chip>
  );
}

function Row({ label, value, color }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, color ? { color } : null]}>{value}</Text>
    </View>
  );
}

function Tile({ label, value, tone }) {
  const palette = {
    danger: { bg: COLORS.dangerSoft, fg: COLORS.danger },
    success: { bg: COLORS.successSoft, fg: COLORS.success },
    primary: { bg: COLORS.primarySoft, fg: COLORS.primary },
    warning: { bg: COLORS.warningSoft, fg: COLORS.warning },
  }[tone || "primary"];
  return (
    <View style={[styles.tile, { backgroundColor: palette.bg }]}>
      <Text style={[styles.tileLabel, { color: palette.fg }]}>{label}</Text>
      <Text variant="titleMedium" style={[styles.tileValue, { color: palette.fg }]}>{value}</Text>
    </View>
  );
}

// «94 clientes» / «1 crédito».
const plural = (n, word) => `${n ?? 0} ${word}${Number(n) === 1 ? "" : "s"}`;

const effColor = (pct) => (pct >= 80 ? COLORS.success : pct >= 50 ? COLORS.warning : COLORS.danger);

// Vista de SUPERVISOR: ranking de los cobradores de las sucursales del
// usuario (cobrado contra meta del período, mora, riesgo y visitas). El
// backend (GET /api/collections/team-productivity) ya aplica el alcance de
// sucursales y exige creditos.productividad.ver.
export default function TeamProductivityScreen() {
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const [period, setPeriod] = useState("month");
  const [sort, setSort] = useState("collected");
  // null = lo que defina la política de la empresa; al tocar un selector queda lo elegido.
  const [baseSel, setBaseSel] = useState(null);
  const [viewSel, setViewSel] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [cachedAt, setCachedAt] = useState(null);
  // Con actividad hoy y sin jornada iniciada (aviso "sin ruta"); vacío si no hay o no se pudo consultar
  const [missingToday, setMissingToday] = useState([]);

  const load = useCallback(
    async (p, isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const res = await cachedFetch(`${session.user.id}:team:${p}`, () => getTeamProductivity(session.token, { period: p }));
        setData(res.data);
        setCachedAt(res.cachedAt);
        // Best-effort: pide el permiso rastreo.ver (distinto de el de este ranking) y
        // necesita señal; si falla, simplemente no se muestra el aviso.
        getMissingWorkdayToday(session.token)
          .then((r) => setMissingToday(r?.data || []))
          .catch(() => setMissingToday([]));
      } catch (e) {
        setError(e?.message || "No se pudo cargar el ranking. Revisá tu conexión.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token, session.user.id],
  );

  useFocusEffect(useCallback(() => { load(period); }, [load, period]));

  const hasAmounts = !!data?.summary?.amounts;
  const base = baseSel || (data?.mora_config?.include_interest === false ? "capital" : "total");
  // Mora y cartera vencida se ven por separado, salvo que el supervisor elija juntarlas.
  const view = viewSel || "separate";
  const fig = useCallback((src) => moraFigures(src, src?.amounts, base, view), [base, view]);
  // Saldo de cartera según lo elegido: solo principal o principal + interés (servidor viejo: solo principal).
  const portfolioOf = useCallback((x) => (base === "capital" ? x.principal_balance : x.total_balance ?? x.principal_balance), [base]);

  // Solo se ofrecen los órdenes que se ven en pantalla: «Vencida» si hay cartera vencida aparte de la mora,
  // «Efectivo» si la empresa muestra el efectivo sin entregar.
  const sortOptions = useMemo(() => {
    const rows = data?.data || [];
    const hasExpired = rows.some((r) => fig(r).expired != null);
    const hasCustody = rows.some((r) => r.custody_pending != null);
    return SORTS.filter(([k]) => (k === "expired" ? hasExpired : k === "custody" ? hasCustody : true));
  }, [data, fig]);
  const sortKey = sortOptions.some(([k]) => k === sort) ? sort : "collected";

  const ranked = useMemo(() => {
    const rows = [...(data?.data || [])];
    if (sortKey === "effectiveness") rows.sort((a, b) => (b.effectiveness_pct ?? -1) - (a.effectiveness_pct ?? -1));
    else if (sortKey === "portfolio") rows.sort((a, b) => portfolioOf(b) - portfolioOf(a));
    else if (sortKey === "overdue") rows.sort((a, b) => fig(b).mora - fig(a).mora);
    else if (sortKey === "expired") rows.sort((a, b) => (fig(b).expired || 0) - (fig(a).expired || 0));
    else if (sortKey === "custody") rows.sort((a, b) => (b.custody_pending ?? -1) - (a.custody_pending ?? -1));
    else rows.sort((a, b) => b.collected_amount - a.collected_amount);
    return rows;
  }, [data, sortKey, fig, portfolioOf]);

  const s = data?.summary;
  const sf = s ? fig(s) : null;
  const moraWord = view === "combined" && hasAmounts ? "Mora + vencido" : "En mora";
  const flagged = (data?.data || []).filter((r) => r.visit_alert?.flagged);
  const periodLabel = PERIODS.find(([k]) => k === period)?.[1] || "";

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <LinearGradient colors={GRADIENTS.dark} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <View style={styles.heroTop}>
          <IconButton icon="arrow-left" iconColor={COLORS.onGradient} onPress={() => navigation.goBack()} />
          <Text variant="titleLarge" style={styles.heroTitle}>Supervisión de cobradores</Text>
        </View>
        <Text style={styles.heroLabel}>{`Cobrado (${periodLabel.toLowerCase()})`}</Text>
        <Text variant="headlineMedium" style={styles.heroAmount}>{money(s?.total_collected || 0)}</Text>
        <Text style={styles.heroSub}>
          {s ? `${s.collectors_count} cobradores · ${s.total_payments} pagos` : " "}
        </Text>
      </LinearGradient>

      <View style={styles.periodBar}>
        <Text style={styles.chipsLabel}>Período</Text>
        {PERIODS.map(([k, label]) => (
          <SelectChip key={k} label={label} active={period === k} onPress={() => setPeriod(k)} />
        ))}
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(period, true)} />}
      >
        {hasAmounts && (
          <>
            <View style={styles.chipsRow}>
              <Text style={styles.chipsLabel}>Montos</Text>
              {BASES.map(([k, label]) => (
                <SelectChip key={k} label={label} active={base === k} onPress={() => setBaseSel(k)} />
              ))}
            </View>
            <View style={styles.chipsRow}>
              <Text style={styles.chipsLabel}>Ver</Text>
              {VIEWS.map(([k, label]) => (
                <SelectChip key={k} label={label} active={view === k} onPress={() => setViewSel(k)} />
              ))}
            </View>
          </>
        )}
        {hasAmounts && (
          <Text style={styles.muted}>
            {base === "capital" ? "Los saldos se muestran solo en principal." : "Los saldos se muestran en principal + interés."}
          </Text>
        )}
        <Pressable style={styles.historyBtn} onPress={() => navigation.navigate("TeamHistory", { base, view: view === "combined" ? "combined" : "separate" })}>
          <MaterialCommunityIcons name="chart-line" size={20} color={COLORS.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.historyTitle}>Historial y comparación</Text>
            <Text style={styles.muted}>Compará con ayer, la semana o el mes: ¿subió o bajó?</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={20} color={COLORS.muted} />
        </Pressable>
        <View style={styles.chipsRow}>
          <Text style={styles.chipsLabel}>Ordenar por</Text>
          {sortOptions.map(([k, label]) => (
            <SelectChip key={k} label={label} active={sortKey === k} onPress={() => setSort(k)} />
          ))}
        </View>

        <OfflineNotice cachedAt={cachedAt} />
        {loading && !data ? <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} /> : null}
        {!!error && <Text style={[styles.empty, { color: COLORS.danger }]}>{error}</Text>}

        {missingToday.length > 0 && (
          <View style={styles.missingBox}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.xs }}>
              <MaterialCommunityIcons name="map-marker-off" size={18} color={COLORS.warning} />
              <Text style={styles.missingTitle}>
                {missingToday.length} cobrador{missingToday.length === 1 ? "" : "es"} con actividad hoy sin jornada iniciada
              </Text>
            </View>
            <Text style={styles.muted}>Cobraron o registraron gestiones, pero no iniciaron su ruta del día.</Text>
            {missingToday.map((u) => (
              <View key={u.user_id} style={styles.missingRow}>
                <Text style={styles.alertName} numberOfLines={1}>{u.user_name}</Text>
                <Text style={styles.muted}>
                  {u.payments_count} pago{u.payments_count === 1 ? "" : "s"} · {u.actions_count} gestion
                  {u.actions_count === 1 ? "" : "es"}
                </Text>
              </View>
            ))}
          </View>
        )}

        {flagged.length > 0 && (
          <View style={styles.alertBox}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACING.xs }}>
              <MaterialCommunityIcons name="map-marker-alert" size={18} color={COLORS.danger} />
              <Text style={styles.alertTitle}>
                {flagged.length} cobrador{flagged.length === 1 ? "" : "es"} con visitas sospechosas esta semana
              </Text>
            </View>
            <Text style={styles.muted}>
              Tres o más visitas registradas lejos del domicilio del cliente en los últimos 7 días.
            </Text>
            {flagged.map((r) => (
              <Pressable
                key={r.collector_id}
                style={styles.alertRow}
                onPress={() =>
                  navigation.navigate("CollectorDetail", {
                    collectorId: r.collector_id,
                    collectorName: r.collector_name,
                    branchName: r.branch_name,
                    period: "week",
                  })
                }
              >
                <Text style={styles.alertName} numberOfLines={1}>{r.collector_name}</Text>
                <Text style={styles.alertCount}>{r.visit_alert.far_7d} de {r.visit_alert.total_7d} lejos</Text>
                <MaterialCommunityIcons name="chevron-right" size={18} color={COLORS.muted} />
              </Pressable>
            ))}
          </View>
        )}

        {data && s && (
          <>
            {s.total_custody != null && (
              <View style={styles.tiles}>
                <Tile label="Efectivo sin entregar (todos)" value={money(s.total_custody)} tone="warning" />
              </View>
            )}
            <View style={styles.tiles}>
              <Tile
                label="Meta del período"
                value={s.effectiveness_pct != null ? `${s.effectiveness_pct}%` : "—"}
                tone={s.effectiveness_pct != null && s.effectiveness_pct >= 80 ? "success" : "warning"}
              />
              <Tile label={`${moraWord}`} value={money(sf.mora)} tone="danger" />
            </View>
            <View style={styles.tiles}>
              <Tile label="Meta de cobro" value={money(s.total_goal)} tone="primary" />
              {sf.expired != null && <Tile label={`Cartera vencida`} value={money(sf.expired)} tone="warning" />}
            </View>
          </>
        )}

        {data && ranked.length === 0 && !error && (
          <Text style={styles.empty}>No hay cobradores con cartera o actividad en tus sucursales.</Text>
        )}

        {ranked.map((r, i) => {
          const f = fig(r);
          return (
          <Pressable
            key={r.collector_id}
            style={styles.card}
            onPress={() =>
              navigation.navigate("CollectorDetail", {
                collectorId: r.collector_id,
                collectorName: r.collector_name,
                branchName: r.branch_name,
                period,
                base,
                view,
                summary: {
                  collected_amount: r.collected_amount,
                  payments_count: r.payments_count,
                  goal_amount: r.goal_amount,
                  effectiveness_pct: r.effectiveness_pct,
                  goal_breakdown: r.goal_breakdown || null,
                  collected_breakdown: r.collected_breakdown || null,
                },
              })
            }
          >
            <View style={styles.cardTop}>
              <View style={styles.rank}>
                <Text style={styles.rankText}>{i + 1}</Text>
              </View>
              <Text style={styles.name} numberOfLines={1}>{r.collector_name}</Text>
              <IconButton icon="chevron-right" size={20} style={{ margin: 0 }} />
            </View>
            {!!r.branch_name && <Text style={styles.muted}>{r.branch_name}</Text>}

            <Row label={`Total cartera (${plural(r.customers_count ?? r.loans_count, r.customers_count != null ? "cliente" : "crédito")})`} value={money(portfolioOf(r))} />
            <Row label={`Cobrado (${plural(r.payments_count, "pago")})`} value={money(r.collected_amount)} color={COLORS.success} />
            {/* A qué cuotas fue lo cobrado (empresas con la meta ampliada). */}
            <GoalBreakdown lines={breakdownLines(r.collected_breakdown, { period, combined: view === "combined" })} />
            <Row
              label={r.effectiveness_pct != null ? `Meta (${r.effectiveness_pct}% de avance)` : "Meta"}
              value={money(r.goal_amount)}
            />
            {/* De qué se compone la meta: cuotas del período, mora y vencido. */}
            <GoalBreakdown lines={breakdownLines(r.goal_breakdown, { period, combined: view === "combined" })} />
            {r.effectiveness_pct != null && (
              <>
                {/* Contenedor de alto fijo: en la web la barra empujaba las filas de abajo fuera de la tarjeta. */}
                <View style={{ height: 6, overflow: "hidden", borderRadius: 3 }}>
                  <ProgressBar
                    progress={Math.min(r.effectiveness_pct, 100) / 100}
                    color={effColor(r.effectiveness_pct)}
                    style={{ height: 6, borderRadius: 3 }}
                  />
                </View>
              </>
            )}
            <Row label={`${view === "combined" && hasAmounts ? "Total mora + vencido" : "Total mora"} (${plural(f.moraLoans, "crédito")})`} value={money(f.mora)} color={f.mora > 0 ? COLORS.danger : undefined} />
            {f.expired != null && (
              <Row
                label={`Total cartera vencida (${plural(f.expiredLoans, "crédito")})`}
                value={money(f.expired)}
                color={f.expired > 0 ? COLORS.warning : undefined}
              />
            )}
            {r.custody_pending != null && (
              <>
                <Row
                  label="Efectivo sin entregar"
                  value={money(r.custody_pending)}
                  color={r.custody_pending > 0 ? COLORS.warning : undefined}
                />
                <Text style={styles.muted}>
                  {r.last_settlement_date ? `Última liquidación: ${r.last_settlement_date}` : "Todavía no ha liquidado (arqueo o depósito)"}
                </Text>
              </>
            )}
            <Row
              label="Visitas verificadas"
              value={r.visits.total > 0 ? `${r.visits.verified} de ${r.visits.total}` : "—"}
              color={r.visits.far > 0 ? COLORS.warning : undefined}
            />
            {r.visits.far > 0 && (
              <Text style={[styles.muted, { color: COLORS.warning }]}>
                {r.visits.far} visita{r.visits.far === 1 ? "" : "s"} lejos del domicilio
              </Text>
            )}
            <Text style={[styles.muted, { color: COLORS.primary, textAlign: "right" }]}>Ver detalle</Text>
          </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
