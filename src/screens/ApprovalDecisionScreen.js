import React, { useContext, useState, useEffect } from "react";
import { View, StyleSheet, Alert, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, TextInput, Button, Chip, HelperText, Divider, IconButton } from "react-native-paper";
import Animated, { FadeIn } from "react-native-reanimated";
import { useNavigation, useRoute } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { decideApproval, previewApprovalTerms } from "../api/approvalApi";
import { getCurrentEvaluation } from "../api/customerEvaluationApi";
import { getCustomerGuarantees } from "../api/guaranteesApi";
import { money } from "../utils/format";
import { ymdToDmy } from "../utils/date";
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

const REFERENCE_LABEL = { FAVORABLE: "Favorable", REGULAR: "Regular", DESFAVORABLE: "Desfavorable" };
const BUREAU_LABEL = { LIMPIO: "Limpio", OBSERVADO: "Observado", NEGATIVO: "Negativo", NO_APLICA: "No aplica" };
const METHODOLOGY_LABEL = { INDIVIDUAL: "Individual", GRUPAL: "Grupal", DESARROLLO_EMPRESARIAL: "Desarrollo empresarial", PERSONAL: "Personal" };
const FREQUENCY_LABEL = { DAILY: "Diaria", WEEKLY: "Semanal", BIWEEKLY: "Quincenal", MONTHLY: "Mensual", DIARIO: "Diaria", SEMANAL: "Semanal", QUINCENAL: "Quincenal", MENSUAL: "Mensual" };

// Una línea «etiqueta … valor» de las tarjetas de la solicitud.
function Line({ label, value, color, bold }) {
  if (value == null || value === "") return null;
  return (
    <View style={styles.row}>
      <Text style={{ color: COLORS.muted, flexShrink: 1, paddingRight: SPACING.xs }}>{label}</Text>
      <Text style={{ fontWeight: bold ? "800" : "600", color: color || COLORS.text, flexShrink: 1, textAlign: "right" }}>{value}</Text>
    </View>
  );
}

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
  // Deducción al desembolsar: vacío = la de la solicitud; el aprobador puede agregarla o cambiarla.
  const [deduction, setDeduction] = useState("");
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
  // Condiciones completas de la solicitud (cargos, cuota estimada, interés total).
  const [terms, setTerms] = useState(null);

  useEffect(() => {
    if (!item?.approval_id || !canApprove) return undefined;
    let alive = true;
    previewApprovalTerms(session.token, item.approval_id, {})
      .then((r) => { if (alive && r?.success !== false) setTerms(r); })
      .catch(() => {});
    return () => { alive = false; };
  }, [item?.approval_id, canApprove, session.token]);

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

  const dedNow = Number((terms?.current?.charges?.deduction ?? terms?.requested?.charges?.deduction) || 0);
  const amountNow = Number(terms?.current?.amount ?? terms?.requested?.amount ?? item?.requested_amount ?? 0);
  const guaranteesTotal = guarantees.reduce((sum, g) => sum + Number(g.value || 0), 0);

  // Capacidad de pago con las condiciones de ESTA solicitud (igual que el paso 3 de la
  // web y la solicitud de la app): cuota mensual equivalente (total a pagar ÷ plazo en
  // meses) contra lo que le sobra al cliente cada mes (ingresos − gastos de su
  // evaluación). La «cuota propuesta» de la evaluación la anota el analista y puede ser
  // otra cosa, por eso no se usa aquí.
  const termMonths = Number(terms?.requested?.term ?? item?.requested_term ?? 0);
  const estimate = terms?.requested?.estimate;
  const monthlyQuota =
    estimate && termMonths > 0 ? (Number(terms?.requested?.amount ?? item?.requested_amount ?? 0) + Number(estimate.total_interest || 0)) / termMonths : null;
  const evIncome = Number(evaluation?.total_income) || 0;
  const evFree = evaluation ? evIncome - (Number(evaluation.total_expenses) || 0) : 0;
  const quotaVsCapacity = monthlyQuota != null && monthlyQuota > 0 && evFree > 0 ? (monthlyQuota / evFree) * 100 : null;
  const quotaVsIncome = monthlyQuota != null && monthlyQuota > 0 && evIncome > 0 ? (monthlyQuota / evIncome) * 100 : null;
  const capacityColor = quotaVsCapacity == null ? COLORS.text : quotaVsCapacity > 100 ? COLORS.danger : quotaVsCapacity > 70 ? COLORS.warning : COLORS.primary;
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
                deduction: status === "APPROVED" && deduction.trim() !== "" ? Number(deduction.replace(",", ".")) : undefined,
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
            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>Cliente</Text>
            <View style={styles.row}>
              <Text style={{ color: COLORS.muted }}>Cédula del cliente</Text>
              <CopyableId value={item.customer_identification} textStyle={{ fontWeight: "600" }} />
            </View>
            <Line label="Tipo de negocio" value={item.business_type_name} />
            <Line label="Negocio" value={item.business_name} />
            <Line label="Ocupación" value={item.occupation} />
            <Line label="Teléfono" value={item.customer_phone} />
            <Line label="Dirección" value={item.customer_address} />
            <Line
              label="Historial"
              value={item.prior_loans === 0 ? "Cliente nuevo" : item.prior_loans > 0 ? `${item.prior_loans} crédito(s) anterior(es)` : null}
              color={item.prior_loans === 0 ? COLORS.warning : undefined}
            />
          </View>

          <View style={[styles.card, { marginTop: SPACING.md }]}>
            <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>Condiciones de la solicitud</Text>
            <Line label="Producto" value={item.product_name} />
            <Line label="Monto solicitado" value={money(item.requested_amount)} bold />
            {terms && Number(terms.current?.amount) !== Number(terms.requested?.amount) && (
              <Line label="Monto vigente (aprobador anterior)" value={money(terms.current.amount)} />
            )}
            <Line label="Plazo" value={(() => { const t = terms?.requested?.term ?? item.requested_term; return t == null ? "-" : `${t} ${Number(t) === 1 ? "mes" : "meses"}`; })()} />
            <Line
              label="Frecuencia de pago"
              value={item.frequency_name || FREQUENCY_LABEL[String(terms?.requested?.frequency || "").toUpperCase()] || terms?.requested?.frequency}
            />
            <Line label="Tasa mensual" value={`${terms?.requested?.rate ?? item.requested_interest_rate ?? "-"}%`} />
            {terms?.requested?.estimate && (
              <>
                <Line
                  label="Cuota estimada"
                  value={`${money(terms.requested.estimate.installment)} × ${terms.requested.estimate.payments}`}
                  bold
                />
                <Line label="Interés total del crédito" value={money(terms.requested.estimate.total_interest)} />
              </>
            )}
            <Line
              label="Primera cuota"
              value={terms?.requested?.first_payment_date ? ymdToDmy(terms.requested.first_payment_date) : terms?.suggested_first_payment_date ? `${ymdToDmy(terms.suggested_first_payment_date)} (sugerida)` : null}
            />
            <Line label="Fecha de la solicitud" value={item.loan_date ? ymdToDmy(String(item.loan_date).slice(0, 10)) : null} />
            <Line label="Límite de tu aprobación" value={item.approver_limit_amount != null ? money(item.approver_limit_amount) : "Sin límite"} />
            <Line label="Gestor" value={item.collector_name} />
            <Line label="Promotor" value={item.promoter_name} />
            <Line label="Registró" value={item.created_by_name} />
          </View>

          {terms?.requested?.charges && (
            <View style={[styles.card, { marginTop: SPACING.md }]}>
              <Text style={{ fontWeight: "700", color: COLORS.text, marginBottom: SPACING.xs }}>Cargos y monto a entregar</Text>
              <Line label="Comisión" value={money(terms.current?.charges?.fee ?? terms.requested.charges.fee)} />
              <Line label="Otros cargos" value={money(terms.current?.charges?.other_charges ?? terms.requested.charges.other_charges)} />
              <Line label="Seguro" value={money(terms.current?.charges?.insurance ?? terms.requested.charges.insurance)} />
              <Line
                label="Deducción al desembolsar"
                value={dedNow > 0 ? money(dedNow) : "Sin deducción"}
                color={dedNow > 0 ? undefined : COLORS.warning}
              />
              <Line
                label="Monto a entregar (monto − deducción)"
                value={money(amountNow - dedNow)}
                bold
              />
            </View>
          )}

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
                  {quotaVsCapacity != null && (
                    <Chip compact icon="cash-check" style={{ backgroundColor: capacityColor + "22" }} textStyle={{ color: capacityColor, fontWeight: "700" }}>
                      Cuota = {quotaVsCapacity.toFixed(0)}% de su capacidad
                    </Chip>
                  )}
                </View>
                {monthlyQuota != null && (
                  <View style={{ marginTop: SPACING.sm, padding: SPACING.sm, borderRadius: RADIUS.md, borderWidth: 1, borderColor: capacityColor, backgroundColor: capacityColor + "11" }}>
                    <Text style={{ fontWeight: "800", color: COLORS.text, marginBottom: 2 }}>Capacidad de pago</Text>
                    <Line label="Cuota mensual equivalente" value={money(monthlyQuota)} />
                    <Line label="Le sobra al mes (ingresos − gastos)" value={evFree > 0 ? money(evFree) : money(0)} />
                    <Line label="Cuota / capacidad de pago" value={quotaVsCapacity != null ? `${quotaVsCapacity.toFixed(0)}%` : "Sin margen"} color={capacityColor} bold />
                    <Line label="Cuota / ingreso total" value={quotaVsIncome != null ? `${quotaVsIncome.toFixed(0)}%` : null} />
                  </View>
                )}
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
                <Line label="Capacidad de pago (veces la cuota)" value={evaluation.payment_capacity_ratio != null ? Number(evaluation.payment_capacity_ratio).toFixed(2) : null} />
                <Line label="Endeudamiento" value={evaluation.indebtedness_ratio != null ? `${(Number(evaluation.indebtedness_ratio) * 100).toFixed(0)} %` : null} />
                <Line label="Metodología" value={METHODOLOGY_LABEL[evaluation.methodology] || evaluation.methodology} />
                <Line label="Años en el negocio" value={evaluation.years_in_business != null ? String(Number(evaluation.years_in_business)) : null} />
                <Line label="Ventas mensuales" value={Number(evaluation.monthly_sales) > 0 ? money(evaluation.monthly_sales) : null} />
                <Line label="Valor del inventario" value={Number(evaluation.inventory_value) > 0 ? money(evaluation.inventory_value) : null} />
                <Line label="Referencias" value={REFERENCE_LABEL[evaluation.references_result] || evaluation.references_result} />
                <Line label="Central de riesgo" value={BUREAU_LABEL[evaluation.bureau_result] || evaluation.bureau_result} />
                <Line label="Fecha de la evaluación" value={evaluation.evaluation_date ? ymdToDmy(String(evaluation.evaluation_date).slice(0, 10)) : null} />
                {Array.isArray(evaluation.concept_values) && evaluation.concept_values.filter((c) => Number(c.value) > 0).length > 0 && (
                  <Text style={{ fontWeight: "700", color: COLORS.muted, fontSize: 12, marginTop: SPACING.xs }}>DETALLE</Text>
                )}
                {(evaluation.concept_values || []).filter((c) => Number(c.value) > 0).map((c) => (
                  <Line key={c.concept_key} label={c.concept_label || c.concept_key} value={money(c.value)} />
                ))}
                {!!evaluation.analyst_comment && <Line label="Comentario del analista" value={evaluation.analyst_comment} />}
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
            {guarantees.length > 0 && Number(item.requested_amount) > 0 && (
              <Line label="Cobertura (garantías ÷ monto)" value={`${(guaranteesTotal / Number(item.requested_amount)).toFixed(2)} veces`} />
            )}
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
                label="Deducción al desembolsar (C$)"
                value={deduction}
                onChangeText={setDeduction}
                keyboardType="decimal-pad"
                placeholder={money(dedNow)}
                style={{ backgroundColor: COLORS.card }}
                outlineStyle={{ borderRadius: RADIUS.md }}
              />
              <HelperText type="info" visible>
                {`Actual: ${money(dedNow)}. Si el gestor la olvidó, escríbala aquí; vacío = no cambiarla. Cambiarla exige comentario.`}
              </HelperText>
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
