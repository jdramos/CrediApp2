import React from "react";
import { View, StyleSheet } from "react-native";
import { Text } from "react-native-paper";
import { COLORS } from "../theme/colors";
import { RADIUS, SPACING } from "../theme/layout";

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.warning,
    padding: SPACING.md,
  },
  text: { color: COLORS.warning, fontWeight: "600" },
});

// Aviso no bloqueante: informa si la sucursal del crédito/solicitud aún no
// abrió el día operativo de hoy (o tiene uno anterior sin cerrar) ANTES de
// que el cobrador intente pagar/crear un crédito y reciba el HTTP 423 del
// backend a mitad de flujo (ver middleware/businessDay.js del backend y
// hooks/useBusinessDayStatus.js).
export default function BusinessDayBanner({ status, branchLabel }) {
  if (!status) return null;

  // pending_action "CLOSE" + is_backlog=false === el día de hoy está
  // abierto y al día -> operación permitida, no hay nada que avisar.
  const isOperational = status.pending_action === "CLOSE" && !status.is_backlog;
  if (isOperational) return null;

  const who = branchLabel ? `La sucursal ${branchLabel}` : "Tu sucursal";
  const dmy = (v) => String(v || "").slice(0, 10).split("-").reverse().join("/");
  // "NONE": el día de hoy ya se cerró y pending_date es el próximo. No es un día atrasado (CMF, 2026-11-30: salía
  // «Hay un día anterior (2026-12-01) sin cerrar» después del cierre de hoy).
  const message =
    status.pending_action === "NONE"
      ? `${who} ya cerró el día de hoy (${dmy(status.today)}). Vas a poder registrar pagos y créditos cuando se abra el ${dmy(status.pending_date)}.`
      : status.pending_action === "OPEN"
        ? `${who} todavía no abrió el día operativo de hoy (${dmy(status.today)}). No vas a poder registrar pagos ni créditos hasta que se abra.`
        : `Hay un día anterior (${dmy(status.pending_date)}) sin cerrar en ${branchLabel ? `la sucursal ${branchLabel}` : "tu sucursal"}. No vas a poder registrar pagos ni créditos hasta que se cierre.`;

  return (
    <View style={styles.wrap}>
      <Text style={styles.text}>{message}</Text>
    </View>
  );
}
