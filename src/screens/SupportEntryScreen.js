import React, { useContext, useEffect, useMemo, useState } from "react";
import { View, StyleSheet, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ActivityIndicator, Button, HelperText, Text, TextInput } from "react-native-paper";
import { SessionContext } from "../auth/SessionContext";
import { supportListTenants, supportListUsers, supportOpenSession } from "../api/supportApi";
import { isNetworkError } from "../api/credimasterClient";
import { COLORS } from "../theme/colors";
import { RADIUS, SPACING } from "../theme/layout";

const LEVELS = [
  { value: "READ_ONLY", label: "Solo lectura", help: "Ve todo, no cambia nada." },
  { value: "FULL", label: "Completo", help: "Puede registrar y corregir." },
];
const DURATIONS = [
  { hours: 4, label: "4 horas" },
  { hours: 24, label: "24 horas" },
  { hours: 168, label: "7 días" },
];

const tenantName = (t) => t.commercial_name || t.legal_name || t.tenant_code;

function Choice({ selected, title, subtitle, onPress }) {
  return (
    <Pressable onPress={onPress} style={[styles.choice, selected && styles.choiceOn]} accessibilityRole="button">
      <Text style={{ color: COLORS.text, fontWeight: "700" }}>{title}</Text>
      {subtitle ? <Text style={{ color: COLORS.muted, fontSize: 12 }}>{subtitle}</Text> : null}
    </Pressable>
  );
}

// Entrada de soporte del superadmin (desde el login de la app): empresa → nivel, duración y usuario
// con el que entrar → abre la sesión de soporte. Mismas reglas que la web: la cuenta debe tener 2FA,
// el acceso es directo (silencioso para la empresa) y queda en la auditoría de CrediMaster.
export default function SupportEntryScreen() {
  const { supportAdmin, enterSupportSession, leaveSupportAdmin } = useContext(SessionContext);
  const token = supportAdmin?.token;
  const [tenants, setTenants] = useState(null);
  const [query, setQuery] = useState("");
  const [tenant, setTenant] = useState(null);
  const [users, setUsers] = useState(null);
  const [userId, setUserId] = useState(null); // null = usuario técnico de soporte
  const [level, setLevel] = useState("READ_ONLY");
  const [hours, setHours] = useState(4);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const fail = (e, fallback) => setError(isNetworkError(e) ? e.message : e?.message || fallback);

  useEffect(() => {
    let alive = true;
    supportListTenants(token)
      .then((rows) => alive && setTenants(rows))
      .catch((e) => alive && (fail(e, "No se pudo cargar las empresas"), setTenants([])));
    return () => {
      alive = false;
    };
  }, [token]);

  const pickTenant = async (t) => {
    setTenant(t);
    setUsers(null);
    setUserId(null);
    setError("");
    try {
      setUsers(await supportListUsers(token, t.id));
    } catch (e) {
      fail(e, "No se pudo cargar los usuarios");
      setUsers([]);
    }
  };

  const enter = async () => {
    setError("");
    setLoading(true);
    try {
      const res = await supportOpenSession(token, tenant.id, { level, hours, userId });
      await enterSupportSession(res);
    } catch (e) {
      fail(e, "No se pudo entrar como soporte");
    } finally {
      setLoading(false);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = tenants || [];
    if (!q) return list;
    return list.filter((t) => `${tenantName(t)} ${t.tenant_code} ${t.legal_name}`.toLowerCase().includes(q));
  }, [tenants, query]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text variant="titleLarge" style={styles.title}>Entrada de soporte</Text>
        <Text style={styles.muted}>{supportAdmin?.full_name || supportAdmin?.username}</Text>

        {!tenant ? (
          <>
            <TextInput label="Buscar empresa" value={query} onChangeText={setQuery} mode="outlined" autoCapitalize="none" />
            {tenants === null ? <ActivityIndicator style={{ marginTop: SPACING.lg }} /> : null}
            {filtered.map((t) => (
              <Choice key={t.id} title={tenantName(t)} subtitle={`${t.tenant_code}${t.status && t.status !== "ACTIVE" ? ` · ${t.status}` : ""}`} onPress={() => pickTenant(t)} />
            ))}
          </>
        ) : (
          <>
            <Text variant="titleMedium" style={styles.title}>{tenantName(tenant)}</Text>
            <Text style={styles.label}>Usuario con el que entrar</Text>
            <Choice selected={userId === null} title="Usuario técnico de soporte" subtitle="Ve como Administrador" onPress={() => setUserId(null)} />
            {users === null ? <ActivityIndicator style={{ marginTop: SPACING.sm }} /> : null}
            {(users || []).map((u) => (
              <Choice
                key={u.id}
                selected={userId === u.id}
                title={u.full_name || u.user_name}
                subtitle={[u.user_name, u.role_name, u.collector_name ? `Cobrador: ${u.collector_name}` : null].filter(Boolean).join(" · ")}
                onPress={() => setUserId(u.id)}
              />
            ))}

            <Text style={styles.label}>Nivel de acceso</Text>
            {LEVELS.map((l) => (
              <Choice key={l.value} selected={level === l.value} title={l.label} subtitle={l.help} onPress={() => setLevel(l.value)} />
            ))}

            <Text style={styles.label}>Duración</Text>
            <View style={{ flexDirection: "row", gap: SPACING.sm }}>
              {DURATIONS.map((d) => (
                <View key={d.hours} style={{ flex: 1 }}>
                  <Choice selected={hours === d.hours} title={d.label} onPress={() => setHours(d.hours)} />
                </View>
              ))}
            </View>
            <HelperText type="info" visible>
              Acceso directo: la empresa no lo ve. Queda en la auditoría de CrediMaster. Usuarios, roles y 2FA siguen protegidos.
            </HelperText>
          </>
        )}

        <HelperText type="error" visible={!!error}>{error}</HelperText>

        {tenant ? (
          <>
            <Button mode="contained" onPress={enter} loading={loading} disabled={loading || users === null} contentStyle={{ height: 48 }}>
              Entrar
            </Button>
            <Button onPress={() => { setTenant(null); setError(""); }} disabled={loading}>Cambiar empresa</Button>
          </>
        ) : null}
        <Button onPress={leaveSupportAdmin} disabled={loading}>Salir</Button>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  body: { padding: SPACING.lg, gap: SPACING.sm },
  title: { fontWeight: "800", color: COLORS.text },
  muted: { color: COLORS.muted },
  label: { marginTop: SPACING.md, fontWeight: "700", color: COLORS.text },
  choice: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
  },
  choiceOn: { borderColor: COLORS.primary, backgroundColor: COLORS.primarySoft },
});
