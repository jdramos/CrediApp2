import React, { useCallback, useContext, useMemo, useState } from "react";
import { View, StyleSheet, FlatList, Pressable, Linking, RefreshControl, Modal, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, TextInput, Chip, ActivityIndicator, Button } from "react-native-paper";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { listInactiveCustomers } from "../api/inactiveCustomersApi";
import { cachedFetch } from "../offline/cache";
import OfflineNotice from "../components/OfflineNotice";
import { withCode } from "../utils/customerLabel";
import { ymdToDmy } from "../utils/date";
import { money } from "../utils/format";
import { COLORS } from "../theme/colors";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  head: { padding: SPACING.lg, paddingBottom: SPACING.sm, gap: SPACING.sm },
  input: { backgroundColor: COLORS.card },
  chips: { flexDirection: "row", gap: SPACING.sm },
  list: { padding: SPACING.lg, paddingTop: SPACING.xs, gap: SPACING.sm },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 4,
    ...SHADOW.card,
  },
  name: { fontWeight: "700", color: COLORS.text },
  sub: { color: COLORS.muted, fontSize: 13 },
  empty: { textAlign: "center", color: COLORS.muted, marginTop: SPACING.xl, paddingHorizontal: SPACING.xl },
  phone: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  assignedBadge: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  assignedText: { color: COLORS.primary, fontWeight: "700", fontSize: 12 },
  addressRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.5)", justifyContent: "flex-end" },
  modalSheet: {
    backgroundColor: COLORS.card,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    maxHeight: "88%",
    padding: SPACING.lg,
  },
  section: { marginTop: SPACING.md, fontWeight: "800", color: COLORS.text },
  line: { flexDirection: "row", justifyContent: "space-between", gap: SPACING.md, paddingVertical: 3 },
  lineLabel: { color: COLORS.muted, fontSize: 13, flexShrink: 0 },
  lineValue: { color: COLORS.text, fontSize: 13, fontWeight: "600", flex: 1, textAlign: "right" },
});

const STATUS_LABEL = { CANCELLED: "Cancelado", PAID: "Pagado", WRITTEN_OFF: "Saneado", CLOSED: "Cerrado" };

function Line({ label, value }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={styles.lineValue} selectable>{String(value)}</Text>
    </View>
  );
}

const addressOf = (r) => r.home_address || r.business_address || "";

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// "Lista de inactivos" del Inicio del gestor: clientes que ya terminaron su crédito y no tienen otro, para ofrecerles
// uno nuevo. Un gestor ve los de su cartera; quien supervisa o administra ve los de su alcance. Sin señal, la última
// copia guardada. Un toque en el cliente abre su ficha (con permiso de clientes) y el teléfono llama.
export default function InactiveCustomersScreen() {
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const canOpenCustomer = session?.permissions?.includes("clientes.ver");
  const collectorId = session?.user?.collector_id || null;
  const userId = session?.user?.id;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [cachedAt, setCachedAt] = useState(null);
  const [onlyEligible, setOnlyEligible] = useState(true);
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState(null);

  const load = useCallback(async () => {
    setError("");
    try {
      // `mine`: el backend devuelve la cartera del gestor MÁS los inactivos
      // asignados a él (responsable). Sin `mine`, solo su cartera por collector_id.
      const { data, cachedAt: at } = await cachedFetch(`inactiveCustomers:${userId}`, () =>
        listInactiveCustomers(session.token, { mine: 1, ...(collectorId ? { collector_id: collectorId } : {}) }),
      );
      setRows(data?.data?.rows || []);
      setCachedAt(at);
    } catch (e) {
      setError(e?.message || "No se pudo cargar la lista de clientes inactivos.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [session?.token, collectorId, userId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const visible = useMemo(() => {
    const q = norm(query.trim());
    return rows.filter((r) => {
      if (onlyEligible && !r.eligible) return false;
      if (!q) return true;
      return [r.customer_name, r.customer_code, r.identification, r.phone].some((v) => norm(v).includes(q));
    });
  }, [rows, onlyEligible, query]);

  const renderItem = ({ item: r }) => (
    <Pressable
      style={styles.card}
      onPress={() => setDetail(r)}
    >
      <Text style={styles.name} numberOfLines={2}>{withCode(r.customer_name, r.customer_code)}</Text>
      {Number(r.responsible_user_id) === Number(userId) && (
        <View style={styles.assignedBadge}>
          <MaterialCommunityIcons name="account-check" size={13} color={COLORS.primary} />
          <Text style={styles.assignedText}>Asignado a mí</Text>
        </View>
      )}
      {addressOf(r) ? (
        <View style={styles.addressRow}>
          <MaterialCommunityIcons name="map-marker-outline" size={15} color={COLORS.muted} style={{ marginTop: 1 }} />
          <Text style={[styles.sub, { flex: 1 }]} numberOfLines={2}>{addressOf(r)}</Text>
        </View>
      ) : null}
      <Text style={styles.sub}>
        {r.days_inactive != null ? `Inactivo hace ${r.days_inactive} día${r.days_inactive === 1 ? "" : "s"}` : "Inactivo"}
        {r.last_end_date ? ` · terminó el ${ymdToDmy(r.last_end_date)}` : ""}
      </Text>
      <Text style={styles.sub}>
        Último crédito {money(r.last_amount)}
        {r.last_max_days_late != null ? ` · atraso máx. ${r.last_max_days_late} día${r.last_max_days_late === 1 ? "" : "s"}` : ""}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        {r.phone ? (
          <Pressable style={styles.phone} onPress={() => Linking.openURL(`tel:${r.phone}`).catch(() => {})} hitSlop={8}>
            <MaterialCommunityIcons name="phone" size={16} color={COLORS.primary} />
            <Text style={{ color: COLORS.primary, fontWeight: "600" }}>{r.phone}</Text>
          </Pressable>
        ) : (
          <Text style={styles.sub}>Sin teléfono</Text>
        )}
        <Text style={{ color: r.eligible ? COLORS.success : COLORS.warning, fontWeight: "700", fontSize: 12 }}>
          {r.eligible ? "Apto para nuevo crédito" : "No apto"}
        </Text>
      </View>
    </Pressable>
  );

  return (
    <SafeAreaView style={styles.safe} edges={["bottom"]}>
      <View style={styles.head}>
        <TextInput
          mode="outlined"
          dense
          placeholder="Buscar por nombre, código, cédula o teléfono"
          value={query}
          onChangeText={setQuery}
          style={styles.input}
          left={<TextInput.Icon icon="magnify" />}
        />
        <View style={styles.chips}>
          <Chip selected={onlyEligible} onPress={() => setOnlyEligible(true)}>Aptos</Chip>
          <Chip selected={!onlyEligible} onPress={() => setOnlyEligible(false)}>Todos</Chip>
        </View>
        {cachedAt != null && <OfflineNotice cachedAt={cachedAt} />}
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: SPACING.xl }} />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(r) => String(r.customer_id)}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={
            <Text style={styles.empty}>
              {error || (rows.length ? "Ningún cliente coincide con la búsqueda." : "No hay clientes inactivos en tu cartera.")}
            </Text>
          }
        />
      )}
      <Modal visible={!!detail} transparent animationType="slide" onRequestClose={() => setDetail(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setDetail(null)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            {detail ? (
              <ScrollView>
                <Text variant="titleMedium" style={styles.name}>{withCode(detail.customer_name, detail.customer_code)}</Text>
                <Text style={{ color: detail.eligible ? COLORS.success : COLORS.warning, fontWeight: "700", fontSize: 12 }}>
                  {detail.eligible ? "Apto para nuevo crédito" : "No apto"}
                  {!detail.eligible && detail.eligibility_reasons?.length ? ` · ${[].concat(detail.eligibility_reasons).join(", ")}` : ""}
                </Text>

                <Text style={styles.section}>Cliente</Text>
                <Line label="Cédula" value={detail.identification} />
                <Line label="Celular" value={detail.cellphone} />
                <Line label="Teléfono" value={detail.telephone} />
                <Line label="Tel. del negocio" value={detail.business_telephone} />
                <Line label="Dirección" value={detail.home_address} />
                <Line label="Negocio" value={detail.business_name} />
                <Line label="Dirección del negocio" value={detail.business_address} />
                <Line label="Sucursal" value={detail.branch_name} />
                <Line label="Promotor" value={detail.promoter_name} />
                <Line label="Gestor" value={detail.collector_name} />
                <Line label="Responsable del seguimiento" value={detail.responsible_name} />

                <Text style={styles.section}>Último crédito</Text>
                <Line label="Crédito" value={detail.last_loan_code} />
                <Line label="Monto" value={money(detail.last_amount)} />
                <Line label="Estado" value={STATUS_LABEL[detail.last_loan_status] || detail.last_loan_status} />
                <Line label="Desembolsado" value={detail.last_disbursement_date ? ymdToDmy(detail.last_disbursement_date) : null} />
                <Line label="Terminó" value={detail.last_end_date ? ymdToDmy(detail.last_end_date) : null} />
                <Line label="Inactivo hace" value={detail.days_inactive != null ? `${detail.days_inactive} día${detail.days_inactive === 1 ? "" : "s"}` : null} />
                <Line label="Atraso máximo" value={detail.last_max_days_late != null ? `${detail.last_max_days_late} día${detail.last_max_days_late === 1 ? "" : "s"}` : null} />
                <Line label="Pagos a tiempo" value={detail.last_on_time_pct != null ? `${Math.round(Number(detail.last_on_time_pct))}%` : null} />
                <Line label="Créditos anteriores" value={detail.loans_count} />

                <View style={{ flexDirection: "row", gap: SPACING.sm, marginTop: SPACING.lg }}>
                  {(detail.phone) ? (
                    <Button mode="outlined" icon="phone" style={{ flex: 1 }} onPress={() => Linking.openURL(`tel:${detail.phone}`).catch(() => {})}>
                      Llamar
                    </Button>
                  ) : null}
                  {canOpenCustomer ? (
                    <Button
                      mode="contained"
                      style={{ flex: 1 }}
                      onPress={() => {
                        const id = detail.customer_id;
                        setDetail(null);
                        navigation.navigate("Clientes", { screen: "CustomerDetail", params: { customerId: id } });
                      }}
                    >
                      Ver ficha
                    </Button>
                  ) : null}
                </View>
                <Button onPress={() => setDetail(null)} style={{ marginTop: SPACING.xs }}>Cerrar</Button>
              </ScrollView>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}
