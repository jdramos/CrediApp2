import React, { useCallback, useContext, useMemo, useState } from "react";
import { View, StyleSheet, ScrollView, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, IconButton, Chip, ActivityIndicator } from "react-native-paper";
import { LinearGradient } from "expo-linear-gradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { getTeamHistory } from "../api/collectionsApi";
import OfflineNotice from "../components/OfflineNotice";
import { cachedFetch } from "../offline/cache";
import { money } from "../utils/format";
import { COLORS, GRADIENTS } from "../theme/colors";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";

// Se piden 45 días: los 14 del listado más el mes anterior de cada uno para poder compararlos.
const FETCH_DAYS = 45;
const LIST_DAYS = 14;
const COMPARES = [
  ["day", "Ayer", "el día anterior"],
  ["week", "Semana", "hace una semana"],
  ["month", "Mes anterior", "hace un mes"],
];
const BASES = [
  ["capital", "Solo principal"],
  ["total", "Principal + interés"],
];
const VIEWS = [
  ["separate", "Mora y vencido aparte"],
  ["combined", "Mora + vencido"],
];
const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

const pad = (n) => String(n).padStart(2, "0");
const parseYmd = (ymd) => {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return y && m && d ? { y, m, d } : null;
};

// "2026-12-02" -> "02/12/2026" (fechas siempre dd/mm/aaaa).
function dmy(ymd) {
  const p = parseYmd(ymd);
  return p ? `${pad(p.d)}/${pad(p.m)}/${p.y}` : String(ymd);
}
function dateLabel(ymd) {
  const p = parseYmd(ymd);
  return p ? `${WEEKDAYS[new Date(p.y, p.m - 1, p.d).getDay()]} ${dmy(ymd)}` : String(ymd);
}

// Fecha de referencia para comparar: un día, una semana o un mes antes (el mismo día del mes anterior).
function targetDate(ymd, mode) {
  const p = parseYmd(ymd);
  if (!p) return null;
  let dt;
  if (mode === "month") {
    const last = new Date(p.y, p.m - 1, 0).getDate(); // último día del mes anterior
    dt = new Date(p.y, p.m - 2, Math.min(p.d, last));
  } else {
    dt = new Date(p.y, p.m - 1, p.d - (mode === "week" ? 7 : 1));
  }
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

// Cierre de referencia: el último con fecha igual o anterior a la buscada (sin salirse de lo cargado).
function refPoint(series, ymd, mode) {
  const target = targetDate(ymd, mode);
  let found = null;
  for (const p of series) {
    if (p.date <= target && p.loans > 0) found = p;
  }
  return found;
}

// Cifras de un punto según lo elegido (capital o capital + interés; aparte o combinadas).
function figures(p, base, view) {
  const cap = base === "capital";
  const mora = cap ? p.mora_capital : p.mora_total;
  const expired = cap ? p.expired_capital : p.expired_total;
  const portfolio = cap ? p.portfolio_capital : p.portfolio_total;
  return view === "combined" ? { portfolio, mora: mora + expired, expired: null } : { portfolio, mora, expired };
}

function diffs(cur, prev) {
  if (!prev) return { portfolio: null, mora: null, expired: null };
  return {
    portfolio: cur.portfolio - prev.portfolio,
    mora: cur.mora - prev.mora,
    expired: cur.expired != null && prev.expired != null ? cur.expired - prev.expired : null,
  };
}

// Variación contra la fecha de comparación. `badWhenUp`: en mora/vencido subir es malo; en cartera subir es bueno.
function Delta({ diff, badWhenUp }) {
  const rounded = Math.round((diff || 0) * 100) / 100;
  if (!rounded) return <Text style={styles.deltaFlat}>sin cambio</Text>;
  const up = rounded > 0;
  const color = (badWhenUp ? up : !up) ? COLORS.danger : COLORS.success;
  return (
    <View style={styles.deltaRow}>
      <MaterialCommunityIcons name={up ? "arrow-up" : "arrow-down"} size={14} color={color} />
      <Text style={[styles.deltaText, { color }]}>{money(Math.abs(rounded))}</Text>
      <Text style={[styles.deltaWord, { color }]}>{up ? "subió" : "bajó"}</Text>
    </View>
  );
}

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

function FigureRow({ label, value, diff, badWhenUp, color }) {
  return (
    <View style={styles.figRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.label}>{label}</Text>
        <Text style={[styles.value, color ? { color } : null]}>{money(value)}</Text>
      </View>
      {diff != null ? <Delta diff={diff} badWhenUp={badWhenUp} /> : null}
    </View>
  );
}

// Tarjeta con las tres cifras de un día y su variación contra la fecha de comparación.
function FiguresCard({ title, subtitle, cur, d, capOnly, view, highlight }) {
  const moraLabel = view === "combined" ? `Mora + vencido${capOnly}` : `Mora${capOnly}`;
  return (
    <View style={[styles.card, highlight ? styles.cardHighlight : null]}>
      <View style={styles.cardTop}>
        <Text style={styles.date} numberOfLines={1}>{title}</Text>
        {!!subtitle && <Text style={styles.muted}>{subtitle}</Text>}
      </View>
      <FigureRow label={moraLabel} value={cur.mora} diff={d.mora} badWhenUp color={COLORS.danger} />
      {cur.expired != null && (
        <FigureRow label={`Cartera vencida${capOnly}`} value={cur.expired} diff={d.expired} badWhenUp color={COLORS.warning} />
      )}
      <FigureRow label="Saldo de cartera" value={cur.portfolio} diff={d.portfolio} />
    </View>
  );
}

// Historial de la cartera de los cobradores a cargo del supervisor: cómo cerró el último día contra ayer, la
// semana o el mes anterior (mora, vencido y saldo de cartera: ¿subió o bajó?), y día por día.
// GET /api/collections/team-history (lee los saldos FINAL de cada cierre).
export default function TeamHistoryScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { session } = useContext(SessionContext);
  const [mode, setMode] = useState("day");
  const [baseSel, setBaseSel] = useState(route.params?.base || null);
  const [viewSel, setViewSel] = useState(route.params?.view || null);
  const [collectorId, setCollectorId] = useState(route.params?.collectorId ?? "all");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [cachedAt, setCachedAt] = useState(null);

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const res = await cachedFetch(`${session.user.id}:team-history:${FETCH_DAYS}`, () => getTeamHistory(session.token, { days: FETCH_DAYS }));
        setData(res.data);
        setCachedAt(res.cachedAt);
      } catch (e) {
        setError(e?.message || "No se pudo cargar el historial. Revisá tu conexión.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token, session.user.id],
  );

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const base = baseSel || (data?.mora_config?.include_interest === false ? "capital" : "total");
  const view = viewSel || "separate";
  const capOnly = base === "capital" ? " (principal)" : " (principal + interés)";
  const modeInfo = COMPARES.find(([k]) => k === mode);

  const collectors = useMemo(() => data?.collectors || [], [data]);
  const totalSeries = useMemo(() => data?.summary || [], [data]);

  // Último cierre contra la fecha de comparación elegida, del total y de cada cobrador.
  const snapshot = useCallback(
    (series) => {
      const last = series[series.length - 1];
      if (!last) return null;
      const ref = refPoint(series, last.date, mode);
      const cur = figures(last, base, view);
      return { date: last.date, refDate: ref?.date || null, cur, d: diffs(cur, ref ? figures(ref, base, view) : null), loans: last.loans };
    },
    [mode, base, view],
  );

  const totalSnap = useMemo(() => snapshot(totalSeries), [snapshot, totalSeries]);
  const collectorSnaps = useMemo(
    () => collectors.map((c) => ({ c, snap: snapshot(c.series) })).filter((x) => x.snap && x.snap.loans > 0),
    [collectors, snapshot],
  );

  // Día por día (más reciente primero), cada cierre contra su propia fecha de comparación.
  const selected = collectorId === "all" ? null : collectors.find((c) => c.collector_id === collectorId);
  const listSeries = selected ? selected.series : totalSeries;
  const rows = useMemo(() => {
    const out = [];
    for (let i = listSeries.length - 1; i >= 0 && out.length < LIST_DAYS; i -= 1) {
      const p = listSeries[i];
      const ref = refPoint(listSeries.slice(0, i), p.date, mode);
      const cur = figures(p, base, view);
      out.push({ date: p.date, cur, d: diffs(cur, ref ? figures(ref, base, view) : null), loans: p.loans, hasRef: !!ref });
    }
    return out;
  }, [listSeries, mode, base, view]);

  const shownSnaps = selected ? collectorSnaps.filter((x) => x.c.collector_id === collectorId) : collectorSnaps;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <LinearGradient colors={GRADIENTS.dark} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <View style={styles.heroTop}>
          <IconButton icon="arrow-left" iconColor={COLORS.onGradient} onPress={() => navigation.goBack()} />
          <Text variant="titleLarge" style={styles.heroTitle}>Historial y comparación</Text>
        </View>
        <Text style={styles.heroSub}>¿Subió o bajó la mora, el vencido y la cartera?</Text>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
      >
        <View style={styles.chipsRow}>
          <Text style={styles.chipsLabel}>Comparar con</Text>
          {COMPARES.map(([k, label]) => (
            <SelectChip key={k} label={label} active={mode === k} onPress={() => setMode(k)} />
          ))}
        </View>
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
        {collectors.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.collectorChips}>
            <SelectChip label="Todos" active={collectorId === "all"} onPress={() => setCollectorId("all")} />
            {collectors.map((c) => (
              <SelectChip
                key={String(c.collector_id)}
                label={c.collector_name}
                active={collectorId === c.collector_id}
                onPress={() => setCollectorId(c.collector_id)}
              />
            ))}
          </ScrollView>
        )}

        <OfflineNotice cachedAt={cachedAt} />
        {loading && !data ? <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} /> : null}
        {!!error && <Text style={[styles.empty, { color: COLORS.danger }]}>{error}</Text>}

        {data && totalSnap && (
          <>
            <Text style={styles.section}>
              {`Último cierre (${dmy(totalSnap.date)}) contra ${modeInfo[2]}`}
              {totalSnap.refDate ? ` (${dmy(totalSnap.refDate)})` : ""}
            </Text>
            {!totalSnap.refDate && (
              <Text style={styles.muted}>Todavía no hay un cierre de esa fecha para comparar.</Text>
            )}
            {!selected && (
              <FiguresCard title="Total" subtitle={`${totalSnap.loans} créditos`} cur={totalSnap.cur} d={totalSnap.d} capOnly={capOnly} view={view} highlight />
            )}
            {shownSnaps.map(({ c, snap }) => (
              <FiguresCard
                key={String(c.collector_id)}
                title={c.collector_name}
                subtitle={`${snap.loans} créditos`}
                cur={snap.cur}
                d={snap.d}
                capOnly={capOnly}
                view={view}
              />
            ))}

            <Text style={styles.section}>{`Día por día${selected ? ` · ${selected.collector_name}` : ""}`}</Text>
            {rows.map((r) => (
              <FiguresCard
                key={r.date}
                title={dateLabel(r.date)}
                subtitle={r.hasRef ? `vs ${modeInfo[2]}` : "sin cierre para comparar"}
                cur={r.cur}
                d={r.d}
                capOnly={capOnly}
                view={view}
              />
            ))}
            <Text style={styles.footnote}>
              Son las cifras con que cerró cada día. Mora y vencido suben en rojo y bajan en verde; la cartera, al revés.
            </Text>
          </>
        )}
        {data && !totalSnap && !error && <Text style={styles.empty}>Todavía no hay cierres para comparar.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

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
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, alignItems: "center" },
  chipsLabel: { color: COLORS.muted, fontSize: 12, marginRight: SPACING.xs },
  collectorChips: { flexDirection: "row", gap: SPACING.xs, alignItems: "center", paddingVertical: SPACING.xs },
  section: { color: COLORS.text, fontWeight: "800", marginTop: SPACING.sm },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
    ...SHADOW.card,
  },
  cardHighlight: { borderColor: COLORS.primary, borderWidth: 2 },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACING.sm },
  date: { color: COLORS.text, fontWeight: "800", flex: 1 },
  muted: { color: COLORS.muted, fontSize: 12 },
  figRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACING.sm },
  label: { color: COLORS.muted, fontSize: 12 },
  value: { color: COLORS.text, fontWeight: "800", fontSize: 16 },
  deltaRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  deltaText: { fontWeight: "700", fontSize: 13 },
  deltaWord: { fontSize: 11 },
  deltaFlat: { color: COLORS.muted, fontSize: 12 },
  empty: { textAlign: "center", color: COLORS.muted, marginTop: SPACING.xl, paddingHorizontal: SPACING.xl },
  footnote: { color: COLORS.muted, fontSize: 11, textAlign: "center" },
});
