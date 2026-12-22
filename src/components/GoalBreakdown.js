import React from "react";
import { View, StyleSheet } from "react-native";
import { Text } from "react-native-paper";
import { money } from "../utils/format";
import { COLORS } from "../theme/colors";
import { SPACING } from "../theme/layout";

// Desglose de la meta y de lo cobrado en Supervisión (política «meta incluye atrasado»):
//   Meta   = cuotas del período + mora + vencido que había al abrirlo.
//   Cobrado = lo que fue a cuotas del período, a mora, a vencido o adelantado.
// `b` viene del servidor (goal_breakdown / collected_breakdown). Con `combined` mora y vencido van en una línea.
export function breakdownLines(b, { period, combined = false } = {}) {
  if (!b) return null;
  const daily = period === "today" || period === "yesterday";
  const lines = [[daily ? "Cuotas del día" : period === "month" ? "Cuotas del mes" : "Cuotas del período", b.period]];
  if (combined) lines.push(["Mora + vencido", (b.mora || 0) + (b.expired || 0)]);
  else lines.push(["Mora", b.mora], ["Vencido", b.expired]);
  if (b.advance !== undefined) lines.push(["Adelantado", b.advance]);
  // Sin renglones en cero: solo lo que tiene monto.
  const shown = lines.filter(([, v]) => Number(v) > 0).map(([label, value]) => ({ label, value }));
  return shown.length ? shown : null;
}

const styles = StyleSheet.create({
  box: { paddingLeft: SPACING.md, gap: 2 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACING.sm },
  label: { color: COLORS.muted, fontSize: 12, flexShrink: 1 },
  value: { color: COLORS.muted, fontSize: 12, fontWeight: "700", textAlign: "right" },
});

export default function GoalBreakdown({ lines }) {
  if (!lines || !lines.length) return null;
  return (
    <View style={styles.box}>
      {lines.map((l) => (
        <View key={l.label} style={styles.row}>
          <Text style={styles.label}>{`· ${l.label}`}</Text>
          <Text style={styles.value}>{money(l.value)}</Text>
        </View>
      ))}
    </View>
  );
}
