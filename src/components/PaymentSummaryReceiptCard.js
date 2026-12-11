import React from "react";
import { View, StyleSheet, Image } from "react-native";
import { Text } from "react-native-paper";
import { money } from "../utils/format";
import { paymentStamp, shortDate, shortDateUpper } from "../utils/receiptDates";
import { COLORS } from "../theme/colors";
import { SPACING } from "../theme/layout";

const INK = "#1F2937";
const LINE = "#D9EEF0";

const styles = StyleSheet.create({
  card: { backgroundColor: "#FFFFFF", paddingHorizontal: SPACING.md, paddingVertical: SPACING.md },
  header: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, marginBottom: SPACING.md },
  logo: { width: 84, height: 72 },
  tenant: { fontSize: 15, fontWeight: "700", color: INK, letterSpacing: 0.5 },
  slogan: { fontSize: 13, color: INK },
  idRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 3 },
  idLabel: { fontSize: 16, color: INK },
  customer: { fontSize: 19, color: INK, flexShrink: 1, textAlign: "right", marginLeft: SPACING.sm },
  idValue: { fontSize: 17, color: INK },
  block: { marginTop: SPACING.md, marginHorizontal: SPACING.sm },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4 },
  rowLabel: { fontSize: 16, color: INK },
  rowValue: { fontSize: 20, color: INK, marginLeft: SPACING.sm },
  rule: { height: 1, backgroundColor: LINE, marginVertical: SPACING.sm },
  payment: { marginTop: SPACING.sm, flexDirection: "row", alignItems: "flex-start", gap: SPACING.sm },
  pNumber: { fontSize: 15, color: INK, width: 16, marginTop: 1 },
  pBar: { width: 2, backgroundColor: INK, alignSelf: "stretch" },
  pBody: { flex: 1, paddingLeft: SPACING.sm },
  pRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
  pLabel: { fontSize: 13, color: INK },
  pValue: { fontSize: 13, color: INK, fontWeight: "700", marginLeft: SPACING.sm },
  total: {
    marginTop: SPACING.sm,
    marginHorizontal: SPACING.sm,
    borderWidth: 1,
    borderColor: INK,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.sm,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  totalLabel: { fontSize: 16, fontWeight: "700", color: INK },
  totalValue: { fontSize: 21, fontWeight: "800", color: INK },
});

const Row = ({ label, value }) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={styles.rowValue}>{value}</Text>
  </View>
);

// Recibo «resumen del crédito» (formato que pidió Dcredit; se activa con la política
// recibo_app_formato = RESUMEN y se arma con GET /api/payments/:id/receipt-summary).
// Encabezado con logo y lema, datos del cliente, estado del crédito y, al final, el pago.
// `summary` es la respuesta del servidor; `amount` el monto del pago; `balance` el saldo
// total de respaldo si el servidor no lo trae (pagos migrados).
export default function PaymentSummaryReceiptCard({ tenantName, logoUrl, customer, summary, amount, balance, copy = false }) {
  const s = summary || {};
  const saldo = s.balance_after ?? balance;
  const amountLabel = Number(s.installment_amount) > 0 ? money(s.installment_amount) : "---";
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        {!!logoUrl && <Image source={{ uri: logoUrl }} style={styles.logo} resizeMode="contain" />}
        <View style={{ flex: 1 }}>
          <Text style={styles.tenant}>{String(tenantName || "").toUpperCase()}</Text>
          {!!s.slogan && <Text style={styles.slogan}>{s.slogan}</Text>}
        </View>
      </View>

      <View style={styles.idRow}>
        <Text style={styles.idLabel}>Nombre</Text>
        <Text style={styles.customer}>{customer?.customer_name}</Text>
      </View>
      {!!customer?.identification && (
        <View style={styles.idRow}>
          <Text style={styles.idLabel}>ID</Text>
          <Text style={styles.idValue}>{customer.identification}</Text>
        </View>
      )}

      <View style={styles.block}>
        <Row label="ID del crédito" value={s.credit_code || "---"} />
        <Row label="Fecha del crédito" value={shortDateUpper(s.loan_date)} />
        <Row label="Próxima cuota" value={shortDate(s.next_due_date)} />
        <Row label="Vencimiento" value={shortDate(s.due_date)} />
        <Row label="Cuotas vencidas" value={String(s.overdue_installments ?? 0)} />
        <Row label="Total intereses" value={money(s.total_interest)} />
        <Row label="Valor cuota" value={amountLabel} />
        <Row label="Total abonado" value={money(s.total_paid)} />
        <View style={styles.rule} />
        <Row label="Saldo total" value={saldo == null ? "---" : money(saldo)} />
        <View style={styles.rule} />
      </View>

      <View style={styles.payment}>
        <Text style={styles.pNumber}>1</Text>
        <View style={styles.pBar} />
        <View style={styles.pBody}>
          <View style={styles.pRow}>
            <Text style={styles.pLabel}>Fecha del pago</Text>
            <Text style={styles.pValue}>{paymentStamp(s.payment_date, s.time)}</Text>
          </View>
          {!!s.applied_to && (
            <View style={styles.pRow}>
              <Text style={styles.pLabel}>Abono a</Text>
              <Text style={styles.pValue}>{s.applied_to}</Text>
            </View>
          )}
          {!!s.method_name && (
            <View style={styles.pRow}>
              <Text style={styles.pLabel}>Método de Pago</Text>
              <Text style={styles.pValue}>{s.method_name}</Text>
            </View>
          )}
        </View>
      </View>

      <View style={styles.total}>
        <Text style={styles.totalLabel}>Abonado</Text>
        <Text style={styles.totalValue}>{money(amount)}</Text>
      </View>
      {copy && <Text style={{ textAlign: "center", color: COLORS.muted, fontSize: 11, marginTop: SPACING.sm }}>COPIA</Text>}
    </View>
  );
}
