import React, { useCallback, useContext, useState } from "react";
import { View, StyleSheet, ScrollView, RefreshControl } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, IconButton, Chip, ActivityIndicator, Button } from "react-native-paper";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useNavigation, useRoute } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { getTeamCollectorDetail, getCollectorProductivity } from "../api/collectionsApi";
import CollectorCharts from "../components/CollectorCharts";
import { breakdownLines } from "../components/GoalBreakdown";
import { money } from "../utils/format";
import { resultLabel } from "../utils/collectionsCatalog";
import { COLORS, GRADIENTS } from "../theme/colors";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import { withCode } from "../utils/customerLabel";

const PERIOD_LABEL = { today: "hoy", yesterday: "ayer", week: "esta semana", last_week: "semana pasada", month: "este mes", last_month: "mes anterior" };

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
  heroSub: { color: COLORS.onGradientMuted },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl, gap: SPACING.md },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
    ...SHADOW.card,
  },
  cardTitle: { fontWeight: "800", color: COLORS.text },
  item: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACING.sm, paddingVertical: 2 },
  itemName: { color: COLORS.text, fontWeight: "600" },
  muted: { color: COLORS.muted, fontSize: 12 },
  value: { color: COLORS.text, fontWeight: "700", textAlign: "right" },
  empty: { color: COLORS.muted, fontSize: 12 },
  alertBox: {
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.danger,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  alertTitle: { color: COLORS.danger, fontWeight: "700" },
  error: { textAlign: "center", color: COLORS.danger, marginTop: SPACING.xl, paddingHorizontal: SPACING.xl },
});

const formatDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);

function visitChip(v) {
  switch (v.visit_verification) {
    case "VERIFIED":
      return { icon: "map-marker-check", label: `Verificada (${formatDistance(v.visit_distance_meters)})`, bg: COLORS.successSoft, fg: COLORS.success };
    case "FAR":
      return { icon: "map-marker-alert", label: `Lejos (${formatDistance(v.visit_distance_meters)})`, bg: COLORS.dangerSoft, fg: COLORS.danger };
    case "NO_GPS":
      return { icon: "map-marker-off", label: "Sin GPS", bg: COLORS.warningSoft, fg: COLORS.warning };
    case "NO_CUSTOMER_LOCATION":
      return { icon: "map-marker-question", label: "Cliente sin ubicación", bg: COLORS.primarySoft, fg: COLORS.primary };
    default:
      return null;
  }
}

// Detalle de UN cobrador para el supervisor: créditos en mora (con
// categoría de riesgo), visitas del período con su verificación GPS y los
// pagos que cobró. Se abre desde el ranking de Supervisión.
export default function CollectorDetailScreen() {
  const navigation = useNavigation();
  const { params } = useRoute();
  const { session } = useContext(SessionContext);
  const [data, setData] = useState(null);
  const [charts, setCharts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");
      // Los gráficos vienen de otra consulta: si falla (permiso, red) el detalle se
      // muestra igual, solo sin gráficos.
      const chartsReq = getCollectorProductivity(session.token, params.collectorId).catch(() => null);
      try {
        setData(await getTeamCollectorDetail(session.token, params.collectorId, params.period));
        setCharts(await chartsReq);
      } catch (e) {
        setError(e?.message || "No se pudo cargar el detalle del cobrador.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [session.token, params.collectorId, params.period],
  );

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // "Ver más": trae la siguiente página de créditos en mora (de a 20) y la agrega.
  // Si el servidor no soporta páginas devuelve las mismas filas: se descartan las
  // repetidas y, si no llegó nada nuevo, no se vuelve a ofrecer el botón.
  const loadMoreOverdue = async () => {
    if (loadingMore || !data) return;
    setLoadingMore(true);
    setMoreError("");
    try {
      const res = await getTeamCollectorDetail(session.token, params.collectorId, params.period, data.overdue_loans.length);
      const known = new Set(data.overdue_loans.map((l) => l.loan_id));
      const fresh = (res?.overdue_loans || []).filter((l) => !known.has(l.loan_id));
      setData((d) => ({
        ...d,
        overdue_loans: [...d.overdue_loans, ...fresh],
        // sin filas nuevas: se iguala el total para ocultar el botón
        overdue_loans_total: fresh.length ? d.overdue_loans_total : d.overdue_loans.length,
      }));
    } catch (e) {
      setMoreError(e?.message || "No se pudieron cargar más créditos.");
    } finally {
      setLoadingMore(false);
    }
  };

  const periodText = PERIOD_LABEL[params.period] || "este mes";

  // Lo que eligió el supervisor en la lista (capital o capital + interés; mora y vencido aparte o juntos).
  // Sin elección (o servidor viejo) se usa lo que ya traía el crédito.
  const baseSel = params.base;
  const viewSel = params.view;
  const loanAmount = (l) => {
    if (baseSel == null || l.overdue_capital == null) return l.overdue_amount;
    return baseSel === "capital" ? l.overdue_capital : l.overdue_total;
  };
  const loanExpired = (l) => (viewSel == null || l.is_expired == null ? l.term_expired : viewSel === "separate" && l.is_expired);
  const capLabel = (baseSel ? baseSel === "capital" : data?.mora_config?.include_interest === false);

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <LinearGradient colors={GRADIENTS.dark} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
        <View style={styles.heroTop}>
          <IconButton icon="arrow-left" iconColor={COLORS.onGradient} onPress={() => navigation.goBack()} />
          <Text variant="titleLarge" style={styles.heroTitle} numberOfLines={1}>
            {data?.collector?.name || params.collectorName || "Cobrador"}
          </Text>
        </View>
        <Text style={styles.heroSub}>
          {[data?.collector?.branch_name || params.branchName, `Período: ${periodText}`].filter(Boolean).join(" · ")}
        </Text>
      </LinearGradient>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
      >
        {loading && !data ? <ActivityIndicator color={COLORS.primary} style={{ marginTop: SPACING.xl }} /> : null}
        {!!error && <Text style={styles.error}>{error}</Text>}

        {data && (
          <>
            {data.visit_alert?.flagged && (
              <View style={styles.alertBox}>
                <Text style={styles.alertTitle}>
                  Visitas sospechosas: {data.visit_alert.far_7d} de {data.visit_alert.total_7d} visitas de los últimos 7
                  días quedaron lejos del domicilio del cliente.
                </Text>
              </View>
            )}

            {data.custody_pending != null && (
              <View style={styles.card}>
                <Text variant="titleMedium" style={styles.cardTitle}>Efectivo sin entregar</Text>
                <Text style={[styles.value, { color: data.custody_pending > 0 ? COLORS.warning : COLORS.text, fontSize: 20 }]}>
                  {money(data.custody_pending)}
                </Text>
                <Text style={styles.muted}>
                  {data.last_settlement_date
                    ? `Última liquidación (arqueo o depósito): ${data.last_settlement_date}`
                    : "Todavía no ha liquidado (arqueo o depósito)."}
                </Text>
              </View>
            )}

            {charts?.linked !== false && (
              <CollectorCharts
                data={charts}
                period={params.period || "month"}
                periodSummary={
                  params.summary
                    ? {
                        title: `Meta de cobro (${periodText})`,
                        collected: params.summary.collected_amount || 0,
                        payments: params.summary.payments_count ?? null,
                        goal: params.summary.goal_amount || 0,
                        effectiveness: params.summary.effectiveness_pct ?? null,
                        // Meta ampliada (mora y vencido) y a qué cuotas fue lo cobrado; null en las demás empresas.
                        goalLines: breakdownLines(params.summary.goal_breakdown, { period: params.period, combined: params.view === "combined" }),
                        collectedLines: breakdownLines(params.summary.collected_breakdown, { period: params.period, combined: params.view === "combined" }),
                      }
                    : null
                }
              />
            )}

            <View style={styles.card}>
              <Text variant="titleMedium" style={styles.cardTitle}>
                Créditos en mora ({data.overdue_loans_total})
              </Text>
              {capLabel && <Text style={styles.muted}>Montos de solo capital.</Text>}
              {data.overdue_loans.length === 0 && <Text style={styles.empty}>No tiene créditos en mora.</Text>}
              {data.overdue_loans.map((l) => (
                <View key={l.loan_id} style={styles.item}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>{l.customer_name ? withCode(l.customer_name, l.customer_code) : `Crédito #${l.credit_code}`}</Text>
                    <Text style={styles.muted}>
                      {`${loanExpired(l) ? "Vencido · " : ""}${l.classification ? `Cat. ${l.classification} · ` : ""}${l.days_overdue} días · ${l.overdue_installments} cuota${l.overdue_installments === 1 ? "" : "s"} vencida${l.overdue_installments === 1 ? "" : "s"}`}
                    </Text>
                  </View>
                  <Text style={[styles.value, { color: COLORS.danger }]}>{money(loanAmount(l))}</Text>
                </View>
              ))}
              {data.overdue_loans_total > data.overdue_loans.length && (
                <>
                  <Text style={styles.muted}>
                    Mostrando {data.overdue_loans.length} de {data.overdue_loans_total} (los más atrasados primero).
                  </Text>
                  <Button mode="outlined" onPress={loadMoreOverdue} loading={loadingMore} disabled={loadingMore} style={{ borderRadius: RADIUS.md }}>
                    Ver más
                  </Button>
                </>
              )}
              {!!moreError && <Text style={styles.error}>{moreError}</Text>}
            </View>

            <View style={styles.card}>
              <Text variant="titleMedium" style={styles.cardTitle}>Visitas ({periodText})</Text>
              {data.visits.length === 0 && <Text style={styles.empty}>No registró visitas en el período.</Text>}
              {data.visits.map((v) => {
                const chip = visitChip(v);
                return (
                  <View key={v.id} style={{ gap: 2 }}>
                    <View style={styles.item}>
                      <Text style={[styles.itemName, { flex: 1 }]} numberOfLines={1}>
                        {v.customer_name ? withCode(v.customer_name, v.customer_code) : `Crédito #${v.credit_code}`}
                      </Text>
                      <Text style={styles.muted}>{v.action_date}</Text>
                    </View>
                    <Text style={styles.muted}>{resultLabel(v.result) || "Sin resultado"}</Text>
                    {chip && (
                      <Chip
                        compact
                        icon={chip.icon}
                        style={{ alignSelf: "flex-start", backgroundColor: chip.bg }}
                        textStyle={{ color: chip.fg, fontWeight: "700" }}
                      >
                        {chip.label}
                      </Chip>
                    )}
                  </View>
                );
              })}
            </View>

            <View style={styles.card}>
              <Text variant="titleMedium" style={styles.cardTitle}>Pagos cobrados ({periodText})</Text>
              {data.payments.length === 0 && <Text style={styles.empty}>No cobró pagos en el período.</Text>}
              {data.payments.map((p) => (
                <View key={p.id} style={styles.item}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemName} numberOfLines={1}>{p.customer_name ? withCode(p.customer_name, p.customer_code) : `Crédito #${p.credit_code}`}</Text>
                    <Text style={styles.muted}>{`${p.payment_date} · ${p.forma_pago_name}`}</Text>
                  </View>
                  <Text style={[styles.value, { color: COLORS.success }]}>{money(p.amount)}</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
