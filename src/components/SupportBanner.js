import React, { useContext, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button, Text } from "react-native-paper";
import { SessionContext } from "../auth/SessionContext";

const pad = (n) => String(n).padStart(2, "0");
const clock = (ts) => {
  const d = new Date(Number(ts));
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// Aviso fijo mientras dura la sesión de soporte (superadmin dentro de una empresa).
export default function SupportBanner() {
  const { session, signOut } = useContext(SessionContext);
  const support = session?.support;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!support) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(timer);
  }, [support]);
  // Al vencer el permiso la sesión ya no sirve: se cierra sola.
  const expired = !!support && Number(support.expires_at_ts) <= Date.now();
  useEffect(() => {
    if (expired) signOut({ force: true, silent: true });
  }, [expired]);
  if (!support || expired) return null;

  const readOnly = support.level !== "FULL";
  const bg = readOnly ? "#B45309" : "#B91C1C";
  return (
    <SafeAreaView edges={["bottom"]} style={{ backgroundColor: bg }}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.text}>
            Soporte · {readOnly ? "Solo lectura" : "Completo"}
            {support.user_label ? ` · como ${support.user_label}` : ""}
          </Text>
          <Text style={styles.sub}>Vence {clock(support.expires_at_ts)}</Text>
        </View>
        <Button compact mode="contained" buttonColor="#FFFFFF" textColor="#111827" onPress={() => signOut({ force: true })}>
          Terminar
        </Button>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 6, gap: 8 },
  text: { color: "#fff", fontWeight: "800" },
  sub: { color: "rgba(255,255,255,0.85)", fontSize: 12 },
});
