import React, { useContext, useState, useEffect } from "react";
import { View, StyleSheet, Alert, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, TextInput, Button, Chip, HelperText, Divider, IconButton } from "react-native-paper";
import Animated, { FadeIn } from "react-native-reanimated";
import { useNavigation, useRoute } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { decideApproval } from "../api/approvalApi";
import { getCurrentEvaluation } from "../api/customerEvaluationApi";
import { getCustomerGuarantees } from "../api/guaranteesApi";
import { money } from "../utils/format";
import { COLORS } from "../theme/colors";
import CopyableId from "../components/CopyableId";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import { withCode } from "../utils/customerLabel";
import KeyboardAwareScroll from "../components/KeyboardAwareScroll";

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xl, gap: SPACING.md },
  header: { fontWeight: "800", color: COLORS.text },
  topBar: { flexDirection: "row", alignItems: "center", paddingHorizontal: SPACING.sm, paddingTop: SPACING.xs },
  topTitle: { fontWeight: "800", color: COLORS.text, flex: 1 },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    ...SHADOW.card,
  },
  amount: { color: COLORS.primary, fontWeight: "800", fontSize: 24, marginTop: 4 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs },
});

const subtypeLabel = (item) => {
  if (item.item_type === "LOAN") return item.item_subtype === "REESTRUCTURACION" ? "Reestructuración (crédito nuevo)" : "Solicitud nueva";
  const map = { PRORROGA: "Prórroga", REESTRUCTURACION: "Reestructuración", REFINANCIAMIENTO: "Refinanciamiento" };
  return map[item.item_subtype] || "Modificación";
};

export default function ApprovalDecisionScreen() {
  const navigation = useNavigation();
  const { params } = useRoute();
  const item = params?.item;
  const { session } = useContext(SessionContext);

  const canApprove = session?.permissions?.includes("aprobaciones.creditos.aprobar");
  const canReject = session?.permissions?.includes("aprobaciones.creditos.rechazar");

  const [amount, setAmount] = useState(String(item?.requested_amount ?? ""));
  const [term, setTerm] = useState(String(item?.requested_term ?? ""));
  const [rate, setRate] = useState(item?.requested_interest_rate != null ? String(item.requested_interest_rate) : "");
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Para decidir, el aprobador necesita ver la evaluación financiera y las
  // garantías del cliente (dueño NESTOR, 2026-12-01). Se consultan por el
  // cliente de la solicitud; el aprobador tiene clientes.evaluacion.ver y
  // garantias.ver. Si falla (sin permiso o sin señal) la sección se oculta.
  const [evaluation, setEvaluation] = useState(null);
  const [guarantees, setGuarantees] = useState([]);
  const [loadingExtra, setLoadingExtra] = useState(false);

  useEffect(() => {
    const customerId = item?.customer_id;
    if (!customerId) return;
    let alive = true;
    setLoadingExtra(true);
    Promise.allSettled([
      getCurrentEvaluation(session.token, customerId),
      getCustomerGuarantees(session.token, customerId),
    ]).then(([ev, gs]) => {
      if (!alive) return;
      if (ev.status === "fulfilled") setEvaluation(ev.value?.id ? ev.value : null);
      if (gs.status === "fulfilled") {
        const list = Array.isArray(gs.value) ? gs.value : gs.value?.data || [];
        setGuarantees(list);
      }
      setLoadingExtra(false);
    });
    return () => {
      alive = false;
    };
  }, [item?.customer_id, session.token]);

  const guaranteesTotal = guarantees.reduce((sum, g) => sum + Number(g.value || 0), 0);
  const riskColor =
    evaluation?.risk_level === "ALTO"
      ? COLORS.danger
      : evaluation?.risk_level === "BAJO"
        ? COLORS.primary
        : COLORS.warning;

  const submit = (status) => {
    Alert.alert(
      status === "APPROVED" ? "Aprobar solicitud" : "Rechazar solicitud",
      `¿Confirmás ${status === "APPROVED" ? "aprobar" : "rechazar"} la solicitud de ${item?.customer_name || "este cliente"}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Confirmar",
          style: status === "APPROVED" ? "default" : "destructive",
          onPress: async () => {
            setError("");
            try {
              setSaving(true);
              await decideApproval(session.token, item.approval_id, {
                status,
                amount: amount ? Number(amount) : undefined,
                term: term ? Number(term) : undefined,
                interest_rate: rate ? Number(rate) : undefined,
                comment: comment || undefined,
              });
              navigation.goBack();
            } catch (e) {
              setError(e?.message ?? "No se pudo registrar la decisión");
            } finally {
              setSaving(false);
            }
          },
        },
      ],
    );
  };

  if (!item) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.topBar}>
          <IconButton icon="arrow-left" onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text variant="titleLarge" style={styles.topTitle}>Decisión de aprobación</Text>
        </View>
        <Text style={{ padding: SPACING.lg }}>No se encontró la solicitud.</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <IconButton icon="arrow-left" onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text variant="titleLarge" style={styles.topTitle}>Decisión de aprobación</Text>
      </View>
      <KeyboardAwareScroll contentContainerStyle={styles.content}>
        <Animated.View entering={FadeIn}>
          <Text variant="headlineSmall" style={styles.header}>{withCode(item.customer_name, item.customer_code)}</Text>
          <Text style={styles.amount}>{money(item.requested_amount)}</Text>

          <View style={styles.chipsRow}>
            <Chip compact icon="tag-outline">{subtypeLabel(item)}</Chip>
            {!!item.branch_name && <Chip compact icon="office-building-outline">{item.branch_name}</Chip>}
            {!!item.requires_committee && (
              <Chip compact icon="account-group" style={{ backgroundColor: COLORS.warningSoft }}>Comité de crédito</Chip>
            )}
          </View>
          {!!item.restructuring_note && (
            <View style={[styles.card, { marginTop: SPACING.md, backgroundColor: COLORS.warningSoft }]}>
              <Text style={{ color: COLORS.text }}>{item.restructuring_note}</Text>
            </View>
          )}

          <View style={[styles.card, { marginTop: SPACING.md }]}>
            <View style={styles.row}>
              <Text style={{ color: COLORS.muted }}>Cédula del cliente</Text>
              <CopyableId value={item.customer_identification} textStyle={{ fontWeight: "600" }} />
            </View>
            <View style={styles.row}>
              <Text style={{ color: COLORS.muted }}>Plazo solicitado</Text>
              <Text style={{ fontWeight: "600" }}>{item.requested_term ?? "-"} cuotas</Text>
            </View>
            <View style={styles.row}>
              <Text style={{ color: COLORS.muted }}>Tasa solicitada</Text>
              <Text style={{ fontWeight: "600" }}>{item.requested_interest_rate ?? "-"}%</Text>
            </View>
            <View style={styles.row}>
              <Text style={{ color: COLORS.muted }}>Límite de tu aprobación</Text>
              <Text style={{ fontWeight: "600" }}>{item.approver_limit_amount != null ? money(item.approver_limit_amount) : "Sin límite"}</Text>
            </View>
          </View>

          {/* Evaluación financiera del cliente — para decidir la aprobación. */}
          <View style={[styles.card, { marginTop: SPACING.md }]}>
            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>
              Evaluación financiera
            </Text>
            {loadingExtra && !evaluation ? (
              <ActivityIndicator style={{ alignSelf: "flex-start", marginVertical: SPACING.xs }} />
            ) : evaluation ? (
              <>
                <View style={styles.chipsRow}>
                  <Chip compact icon="star-outline">Puntaje {Number(evaluation.final_score || 0).toFixed(0)}/100</Chip>
                  <Chip compact icon="shield-alert-outline" style={{ backgroundColor: riskColor + "22" }} textStyle={{ color: riskColor, fontWeight: "700" }}>
                    Riesgo {evaluation.risk_level || "—"}
                  </Chip>
                  {!!evaluation.recommendation && (
                    <Chip compact icon="clipboard-check-outline">{evaluation.recommendation}</Chip>
                  )}
                </View>
                <View style={[styles.row, { marginTop: SPACING.xs }]}>
                  <Text style={{ color: COLORS.muted }}>Ingresos totales</Text>
                  <Text style={{ fontWeight: "600" }}>{money(evaluation.total_income)}</Text>
                </View>
                <View style={styles.row}>
                  <Text style={{ color: COLORS.muted }}>Gastos totales</Text>
                  <Text style={{ fontWeight: "600" }}>{money(evaluation.total_expenses)}</Text>
                </View>
                <View style={styles.row}>
                  <Text style={{ color: COLORS.muted }}>Flujo disponible</Text>
                  <Text style={{ fontWeight: "600" }}>{money(evaluation.available_cash_flow)}</Text>
                </View>
                <View style={styles.row}>
                  <Text style={{ color: COLORS.muted }}>Cuota propuesta</Text>
                  <Text style={{ fontWeight: "600" }}>{money(evaluation.proposed_installment)}</Text>
                </View>
              </>
            ) : (
              <Text style={{ color: COLORS.muted }}>Este cliente no tiene evaluación financiera registrada.</Text>
            )}
          </View>

          {/* Garantías del cliente — valor y a qué crédito están comprometidas. */}
          <View style={[styles.card, { marginTop: SPACING.md }]}>
            <View style={styles.row}>
              <Text style={{ fontWeight: "700", color: COLORS.text }}>Garantías</Text>
              {guarantees.length > 0 && (
                <Text style={{ fontWeight: "700", color: COLORS.primary }}>{money(guaranteesTotal)}</Text>
              )}
            </View>
            {loadingExtra && guarantees.length === 0 ? (
              <ActivityIndicator style={{ alignSelf: "flex-start", marginVertical: SPACING.xs }} />
            ) : guarantees.length > 0 ? (
              guarantees.map((g) => (
                <View key={g.id} style={{ marginTop: SPACING.xs }}>
                  <View style={styles.row}>
                    <Text style={{ color: COLORS.text, flex: 1, paddingRight: SPACING.xs }}>
                      {[g.article, g.brand, g.series].filter(Boolean).join(" · ") || "Garantía"}
                    </Text>
                    <Text style={{ fontWeight: "600" }}>{money(g.value)}</Text>
                  </View>
                  {g.is_committed && (
                    <Chip compact icon="lock-outline" style={{ alignSelf: "flex-start", marginTop: 2, backgroundColor: COLORS.warningSoft }}>
                      Comprometida{g.committed_credit_code ? ` · ${g.committed_credit_code}` : ""}
                    </Chip>
                  )}
                </View>
              ))
            ) : (
              <Text style={{ color: COLORS.muted, marginTop: SPACING.xs }}>El cliente no tiene garantías registradas.</Text>
            )}
          </View>

          {(canApprove || canReject) && (
            <View style={[styles.card, { marginTop: SPACING.md }]}>
              <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>
                Ajustar términos (opcional)
              </Text>
              <TextInput
                mode="outlined"
                label="Monto a aprobar"
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                style={{ backgroundColor: COLORS.card, marginBottom: SPACING.xs }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
              <TextInput
                mode="outlined"
                label="Plazo (cuotas)"
                value={term}
                onChangeText={setTerm}
                keyboardType="number-pad"
                style={{ backgroundColor: COLORS.card, marginBottom: SPACING.xs }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
              <TextInput
                mode="outlined"
                label="Tasa de interés (%)"
                value={rate}
                onChangeText={setRate}
                keyboardType="decimal-pad"
                style={{ backgroundColor: COLORS.card, marginBottom: SPACING.xs }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
              <TextInput
                mode="outlined"
                label="Comentario"
                value={comment}
                onChangeText={setComment}
                multiline
                style={{ backgroundColor: COLORS.card }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
            </View>
          )}

          <HelperText type="error" visible={!!error}>{error}</HelperText>

          <View style={{ flexDirection: "row", gap: SPACING.sm, marginTop: SPACING.md }}>
            {canReject && (
              <Button
                mode="outlined"
                textColor={COLORS.danger}
                style={{ flex: 1, borderRadius: RADIUS.md, borderColor: COLORS.danger }}
                onPress={() => submit("REJECTED")}
                loading={saving}
                disabled={saving}
              >
                Rechazar
              </Button>
            )}
            {canApprove && (
              <Button
                mode="contained"
                style={{ flex: 1, borderRadius: RADIUS.md }}
                onPress={() => submit("APPROVED")}
                loading={saving}
                disabled={saving}
              >
                Aprobar
              </Button>
            )}
          </View>
        </Animated.View>
      </KeyboardAwareScroll>
    </SafeAreaView>
  );
}
