import React, { useCallback, useContext, useMemo, useRef, useState } from "react";
import { View, StyleSheet, FlatList, Image, Linking } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text, Card, Button, ActivityIndicator, HelperText, IconButton, Portal, Modal, TextInput, Chip, Searchbar } from "react-native-paper";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { SessionContext } from "../auth/SessionContext";
import { getDeliveryPhotoTypes, getPendingDeliveries, markDelivered, reportNotDelivered, MAX_DELIVERY_PHOTOS } from "../api/remittanceApi";
import { getCreditPolicies } from "../api/creditPolicyApi";
import { isGalleryAllowed, pickImage } from "../utils/imagePicker";
import { isNetworkError } from "../api/credimasterClient";
import { cachedFetch } from "../offline/cache";
import { enqueue, listQueue } from "../offline/queue";
import { persistLocalFile } from "../offline/filePersist";
import { useSync } from "../offline/SyncProvider";
import OfflineNotice from "../components/OfflineNotice";
import { confirmAction } from "../utils/confirm";
import { ensureWorkday } from "../tracking/workday";
import { money } from "../utils/format";
import { COLORS } from "../theme/colors";
import CopyableId from "../components/CopyableId";
import { RADIUS, SHADOW, SPACING } from "../theme/layout";
import { withCode } from "../utils/customerLabel";
import { customerDestination, openDirections } from "../utils/maps";
import KeyboardAwareScroll from "../components/KeyboardAwareScroll";
import useKeyboardModalStyle from "../components/useKeyboardModalStyle";

// Para buscar sin importar mayúsculas ni tildes.
const norm = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

const IMAGE_REQUIRED_TRUE = ["true", "1", "si", "sí"];

// Tipos de la cola offline que son entregas de esta pantalla.
const DELIVERY_QUEUE_TYPES = ["DELIVERY", "DELIVERY_FAILED"];

const METHOD_LABEL = { CHEQUE: "Cheque", TRANSFERENCIA: "Transferencia", EFECTIVO: "Efectivo" };

// Motivos de «No se pudo entregar» (mismos códigos que el servidor).
const FAILED_REASONS = [
  ["CLIENTE_AUSENTE", "Cliente no estaba"],
  ["CLIENTE_DESISTE", "Ya no quiere el crédito"],
  ["DIRECCION_INCORRECTA", "Dirección incorrecta"],
  ["OTRO", "Otro"],
];

// De dónde sale el dinero: número de cheque y cuenta, o la caja.
const sourceLabel = (item) => {
  if (item.check_number) return `Cheque #${item.check_number}${item.bank_account_alias ? ` · ${item.bank_account_alias}` : ""}`;
  // Efectivo del fondo de campo del desembolsador (cash_registers.register_type = CAMPO): se rotula para que sepa que sale de su fondo.
  // (Si el nombre ya dice «campo», como «Caja de campo – Nombre», no se repite.)
  if (item.cash_register_name) {
    return item.cash_register_type === "CAMPO" && !/campo/i.test(item.cash_register_name)
      ? `${item.cash_register_name} (fondo de campo)`
      : item.cash_register_name;
  }
  return item.bank_account_alias || "";
};

// Desglose de por qué el neto a entregar (item.amount) es menor que el monto
// solicitado: deducción, seguro adelantado, otros cargos y el saldo del crédito
// anterior que se descontó en una renovación (lo que falta para cuadrar). Solo
// se muestra el solicitado cuando hay algo descontado; los renglones en 0 se omiten.
const deliveryBreakdown = (item) => {
  const n = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const solicitado = n(item.loan_amount);
  const deduccion = n(item.loan_deduction);
  const seguro = n(item.loan_insurance);
  const otros = n(item.loan_other_charges);
  const neto = n(item.amount);
  const saldoAnterior = n(solicitado - deduccion - seguro - otros - neto);
  if (!solicitado || solicitado <= neto + 0.01) return [];
  const lines = [{ label: "Monto solicitado", value: solicitado }];
  if (deduccion > 0) lines.push({ label: "Deducción", value: deduccion });
  if (seguro > 0) lines.push({ label: "Seguro", value: seguro });
  if (otros > 0) lines.push({ label: "Otros cargos", value: otros });
  if (saldoAnterior > 0.01) lines.push({ label: "Saldo anterior descontado", value: saldoAnterior });
  return lines;
};

// disbursed_at llega como "YYYY-MM-DD HH:mm:ss" en hora de Nicaragua (la
// sesión MySQL está en -06:00), así que se muestra tal cual, sin convertir zona.
const formatDisbursedAt = (value) => {
  const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : "";
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  headerRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: SPACING.md, paddingTop: SPACING.sm },
  title: { fontWeight: "800", color: COLORS.text },
  sub: { color: COLORS.muted, marginTop: 2, paddingHorizontal: SPACING.lg, marginBottom: SPACING.sm },
  listContent: { padding: SPACING.lg, paddingTop: 0, paddingBottom: SPACING.xl, gap: SPACING.sm },
  row: {
    backgroundColor: COLORS.card,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    ...SHADOW.card,
  },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  name: { fontWeight: "700", color: COLORS.text, flex: 1 },
  amount: { fontWeight: "800", color: COLORS.primary, fontSize: 16 },
  muted: { color: COLORS.muted, marginTop: 2, fontSize: 12 },
  where: { color: COLORS.text, marginTop: 2, fontSize: 13 },
  empty: { textAlign: "center", color: COLORS.muted, marginTop: SPACING.xl, paddingHorizontal: SPACING.xl },
  modal: { backgroundColor: COLORS.card, margin: SPACING.lg, borderRadius: RADIUS.lg, padding: SPACING.md },
  photosRow: { flexDirection: "row", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.sm },
  thumb: { width: 76, height: 76, borderRadius: RADIUS.md, backgroundColor: COLORS.border },
  thumbWrap: { position: "relative" },
  typeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    marginTop: SPACING.sm,
    padding: SPACING.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
  },
  thumbRemove: { position: "absolute", top: -10, right: -10, margin: 0, backgroundColor: COLORS.card },
});

export default function PendingDeliveriesScreen() {
  const modalStyle = useKeyboardModalStyle(styles.modal);
  const navigation = useNavigation();
  const { session } = useContext(SessionContext);
  const { refreshPendingCount } = useSync();

  const [deliveries, setDeliveries] = useState([]);
  // Sin señal: fecha de la copia guardada de la lista, y entregas ya marcadas aquí que esperan la señal ({ loan_id: ítem de la cola }).
  const [cachedAt, setCachedAt] = useState(null);
  const [queued, setQueued] = useState({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // null = no se pudo leer la política (sin permiso de catálogos); el
  // servidor igual la valida y su mensaje se muestra al confirmar.
  const [imageRequired, setImageRequired] = useState(null);

  const [active, setActive] = useState(null); // remesa seleccionada para confirmar
  // "deliver" = Marcar entregado; "failed" = No se pudo entregar.
  const [mode, setMode] = useState("deliver");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const savingRef = useRef(false);
  const [notes, setNotes] = useState("");
  // Cada foto lleva typeId: el renglón de la lista de la empresa (null = otra foto).
  const [photos, setPhotos] = useState([]);
  // Lista de fotos que pide la empresa (vacía = fotos sueltas, como antes).
  const [photoList, setPhotoList] = useState({ types: [], max: MAX_DELIVERY_PHOTOS });
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");

  // Busca por nombre, código o cédula del cliente, número de crédito, cheque o caja; varias palabras = todas deben coincidir.
  const visibleDeliveries = useMemo(() => {
    const words = norm(search).split(/\s+/).filter(Boolean);
    if (!words.length) return deliveries;
    return deliveries.filter((d) => {
      const hay = norm(
        [d.customer_name, d.customer_code, d.customer_identification, d.credit_code, d.loan_id, d.check_number, d.cash_register_name, d.bank_account_alias].join(" "),
      );
      return words.every((w) => hay.includes(w));
    });
  }, [deliveries, search]);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      // Sin señal se muestra la última lista guardada (offline/cache.js).
      const res = await cachedFetch(`${session.user.id}:pendingDeliveries`, () => getPendingDeliveries(session.token));
      setDeliveries(res.data?.data || []);
      setCachedAt(res.cachedAt);
    } catch (e) {
      setError(isNetworkError(e) ? "Sin señal y todavía no hay una lista guardada. Abrí la app una vez con señal." : e?.message ?? "Error cargando entregas pendientes");
    } finally {
      setLoading(false);
    }
    const waiting = {};
    (await listQueue().catch(() => [])).forEach((i) => {
      if (DELIVERY_QUEUE_TYPES.includes(i.type)) waiting[String(i.payload?.loanId)] = i;
    });
    setQueued(waiting);
  }, [session.token, session.user.id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  useFocusEffect(
    useCallback(() => {
      getCreditPolicies(session.token)
        .then((rows) => {
          const policy = (rows || []).find((p) => p.policy_key === "delivery_image_required");
          setImageRequired(IMAGE_REQUIRED_TRUE.includes(String(policy?.policy_value || "").trim().toLowerCase()));
        })
        .catch(() => {});
      getDeliveryPhotoTypes(session.token, session.user.id)
        .then(setPhotoList)
        .catch(() => {}); // sin lista guardada: fotos sueltas; el servidor igual valida
    }, [session.token, session.user.id]),
  );

  // La lista aplica al marcar entregado; «No se pudo entregar» sigue con fotos sueltas.
  const listTypes = mode === "deliver" ? photoList.types : [];
  const maxPhotos = listTypes.length ? photoList.max : MAX_DELIVERY_PHOTOS;
  // En una reestructuración no se entrega dinero: la lista se ofrece pero no se exige.
  const listRequired = Number(active?.is_restructuring) !== 1;
  const missingTypes = listRequired ? listTypes.filter((t) => t.is_mandatory && !photos.some((p) => p.typeId === t.id)) : [];
  const loosePhotos = photos.map((p, i) => ({ p, i })).filter(({ p }) => !listTypes.some((t) => t.id === p.typeId));

  const openConfirm = (item, nextMode = "deliver") => {
    setActive(item);
    setMode(nextMode);
    setReason("");
    setNotice("");
    setNotes("");
    setPhotos([]);
    setModalError("");
  };

  // Cámara dentro de la app (components/InAppCameraHost.js); con el permiso
  // «Subir fotos desde la galería» también deja elegir de la galería.
  // `typeId`: foto de la lista; tomarla otra vez reemplaza la anterior.
  const capturePhoto = async (typeId = null) => {
    try {
      const file = await pickImage();
      if (!file) return;
      setModalError("");
      setPhotos((list) => [...(typeId ? list.filter((p) => p.typeId !== typeId) : list), { ...file, typeId }].slice(0, maxPhotos));
    } catch (e) {
      setModalError(e?.message ?? "No se pudo capturar la foto");
    }
  };

  // Sin señal: la entrega (con sus fotos) se guarda en el teléfono con la hora REAL en que se
  // confirmó y se envía sola cuando vuelva la red (offline/syncManager.js). El servidor toma esa
  // hora como la de la entrega.
  const queueDelivery = async (type, payload, label, doneMessage) => {
    const files = [];
    for (const f of photos) files.push({ ...f, uri: await persistLocalFile(f.uri, f.name) });
    await enqueue({ type, label, payload: { ...payload, loanId: active.loan_id, files } });
    refreshPendingCount();
    setActive(null);
    setNotice(doneMessage);
    load();
  };

  const submitDelivery = async () => {
    if (savingRef.current) return;
    // Jornada obligatoria para quien entrega (ver tracking/workday.js): la ruta de sus entregas queda registrada.
    if (!(await ensureWorkday(session, "entregas"))) return;
    savingRef.current = true;
    const deliveredAtDevice = new Date().toISOString();
    const photoTypes = listTypes.length ? photos.map((p) => p.typeId || null) : undefined;
    try {
      setSaving(true);
      setModalError("");
      try {
        await markDelivered(session.token, active.loan_id, { deliveryNotes: notes, files: photos, photoTypes });
        setActive(null);
        load();
      } catch (e) {
        if (!isNetworkError(e)) throw e;
        await queueDelivery(
          "DELIVERY",
          { deliveryNotes: notes, deliveredAtDevice, photoTypes },
          `Entrega — crédito #${active.credit_code || active.loan_id} · ${active.customer_name}`,
          "Sin señal: la entrega quedó guardada con la hora en que la confirmaste y se envía sola cuando vuelva la red.",
        );
      }
    } catch (e) {
      setModalError(e?.message ?? "No se pudo registrar la entrega");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const submitNotDelivered = async () => {
    if (savingRef.current) return;
    if (!(await ensureWorkday(session, "entregas"))) return;
    savingRef.current = true;
    const deliveredAtDevice = new Date().toISOString();
    try {
      setSaving(true);
      setModalError("");
      try {
        const res = await reportNotDelivered(session.token, active.loan_id, { reasonCode: reason, notes, files: photos });
        setActive(null);
        setNotice(res?.message || "Quedó reportado. Devolvé el dinero a la oficina.");
        load();
      } catch (e) {
        if (!isNetworkError(e)) throw e;
        await queueDelivery(
          "DELIVERY_FAILED",
          { reasonCode: reason, notes, deliveredAtDevice },
          `No se pudo entregar — crédito #${active.credit_code || active.loan_id} · ${active.customer_name}`,
          "Sin señal: el reporte quedó guardado y se envía solo cuando vuelva la red. Devolvé el dinero a la oficina.",
        );
      }
    } catch (e) {
      setModalError(e?.message ?? "No se pudo registrar el reporte");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const confirmNotDelivered = () => {
    if (!reason) {
      setModalError("Elegí el motivo por el que no se pudo entregar.");
      return;
    }
    if (reason === "OTRO" && notes.trim().length < 5) {
      setModalError("Explicá el motivo en la nota (al menos 5 letras).");
      return;
    }
    confirmAction(
      "No se pudo entregar",
      `¿Confirmás que NO entregaste el dinero a ${active?.customer_name}? Tenés que devolverlo a la oficina.`,
      submitNotDelivered,
    );
  };

  const confirmDelivery = () => {
    if (missingTypes.length) {
      setModalError(`Faltan fotos obligatorias: ${missingTypes.map((t) => t.title).join(", ")}.`);
      return;
    }
    if (imageRequired === true && !photos.length) {
      setModalError("Tomá al menos una foto de la entrega: es obligatoria.");
      return;
    }
    confirmAction("Confirmar entrega", `¿Confirmás que el crédito de ${active?.customer_name} ya fue entregado al cliente?`, submitDelivery);
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.headerRow}>
        <IconButton icon="arrow-left" onPress={() => navigation.goBack()} />
        <Text variant="headlineSmall" style={styles.title}>Mis entregas pendientes</Text>
      </View>
      <Text style={styles.sub}>Créditos ya desembolsados que faltan entregar al cliente</Text>

      <HelperText type="error" visible={!!error} style={{ marginHorizontal: SPACING.lg }}>{error}</HelperText>
      {!!notice && (
        <Card style={{ marginHorizontal: SPACING.lg, marginBottom: SPACING.sm, padding: SPACING.md, backgroundColor: COLORS.primarySoft }}>
          <Text style={{ color: COLORS.text }}>{notice}</Text>
        </Card>
      )}
      {!!cachedAt && (
        <View style={{ marginHorizontal: SPACING.lg, marginBottom: SPACING.sm }}>
          <OfflineNotice cachedAt={cachedAt} />
        </View>
      )}
      {!loading && deliveries.length > 0 && (
        <Searchbar
          placeholder="Buscar por nombre, cédula o crédito"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          autoCapitalize="none"
          style={{ marginHorizontal: SPACING.lg, marginBottom: SPACING.sm, backgroundColor: COLORS.card, borderRadius: RADIUS.md }}
          inputStyle={{ minHeight: 0 }}
        />
      )}
      {loading && <ActivityIndicator style={{ marginTop: SPACING.lg }} />}

      {!loading && (
        <FlatList
          data={visibleDeliveries}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <Text style={styles.empty}>
              {deliveries.length && search.trim() ? "Ninguna entrega coincide con la búsqueda." : "No tenés entregas pendientes."}
            </Text>
          }
          renderItem={({ item }) => (
            <Card style={styles.row}>
              <View style={styles.rowTop}>
                <Text style={styles.name}>{withCode(item.customer_name, item.customer_code)}</Text>
                <Text style={styles.amount}>{money(item.amount)}</Text>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                <Text style={styles.muted}>Crédito #{item.credit_code || item.loan_id} · </Text>
                <CopyableId label="Cédula: " value={item.customer_identification} textStyle={styles.muted} />
              </View>
              {/* Desglose: por qué el neto a entregar difiere del monto solicitado (deducciones, saldo anterior). */}
              {deliveryBreakdown(item).map((line) => (
                <Text key={line.label} style={styles.muted}>{line.label}: {money(line.value)}</Text>
              ))}
              {!!sourceLabel(item) && <Text style={styles.muted}>{sourceLabel(item)}</Text>}
              {Number(item.is_restructuring) === 1 && (
                <Text style={{ color: COLORS.warning, fontWeight: "700" }}>
                  Reestructuración: no se entrega dinero; el cliente firma los documentos del crédito nuevo.
                </Text>
              )}
              {!!formatDisbursedAt(item.disbursed_at) && (
                <Text style={styles.muted}>Desembolsado: {formatDisbursedAt(item.disbursed_at)}</Text>
              )}
              {/* Dónde entregarlo: domicilio, negocio, teléfono y «Cómo llegar» si el cliente tiene la ubicación guardada. */}
              {!!item.home_address && (
                <Text style={styles.where}>
                  {item.business_address && item.business_address !== item.home_address ? "Casa: " : "Dirección: "}
                  {item.home_address}
                </Text>
              )}
              {!!item.business_address && item.business_address !== item.home_address && (
                <Text style={styles.where}>Negocio: {item.business_address}</Text>
              )}
              {!!item.customer_phone && (
                <Text style={[styles.where, { color: COLORS.primary, fontWeight: "700" }]} onPress={() => Linking.openURL(`tel:${item.customer_phone}`).catch(() => {})}>
                  Tel: {item.customer_phone}
                </Text>
              )}
              {!!customerDestination(item) && (
                <Button mode="outlined" compact icon="map-marker-radius-outline" onPress={() => openDirections(item)} style={{ borderRadius: RADIUS.md, alignSelf: "flex-start", marginTop: SPACING.xs }}>
                  Cómo llegar
                </Button>
              )}
              {!!queued[String(item.loan_id)] && (
                <Text style={{ color: queued[String(item.loan_id)].status === "FAILED" ? COLORS.danger : COLORS.warning, fontWeight: "700", marginTop: 2 }}>
                  {queued[String(item.loan_id)].status === "FAILED"
                    ? "El envío fue rechazado: revisalo en Pendientes por enviar."
                    : queued[String(item.loan_id)].type === "DELIVERY_FAILED"
                      ? "Reporte guardado sin señal: se envía al volver la red."
                      : "Entrega guardada sin señal: se envía al volver la red."}
                </Text>
              )}
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: SPACING.xs }}>
                <Chip compact style={{ backgroundColor: COLORS.primarySoft }}>
                  {METHOD_LABEL[item.disbursement_method] || item.disbursement_method}
                </Chip>
                <Button mode="contained" compact disabled={!!queued[String(item.loan_id)]} onPress={() => openConfirm(item)} style={{ borderRadius: RADIUS.md }}>
                  Marcar entregado
                </Button>
              </View>
              <Button
                mode="text"
                compact
                icon="close-circle-outline"
                disabled={!!queued[String(item.loan_id)]}
                textColor={COLORS.danger}
                onPress={() => openConfirm(item, "failed")}
                style={{ alignSelf: "flex-end", marginTop: SPACING.xs }}
              >
                No se pudo entregar
              </Button>
            </Card>
          )}
        />
      )}

      <Portal>
        <Modal visible={!!active} onDismiss={() => setActive(null)} contentContainerStyle={modalStyle}>
          <KeyboardAwareScroll style={{ maxHeight: 520 }}>
            <Text variant="titleMedium" style={{ fontWeight: "800", color: mode === "failed" ? COLORS.danger : COLORS.text }}>
              {mode === "failed" ? "No se pudo entregar" : "Confirmar entrega"}
            </Text>
            <Text style={{ color: COLORS.muted, marginTop: 2 }}>{withCode(active?.customer_name, active?.customer_code)}</Text>
            <Text style={{ color: COLORS.muted }}>
              {money(active?.amount)} ·{" "}
              {(active && sourceLabel(active)) || METHOD_LABEL[active?.disbursement_method] || active?.disbursement_method}
            </Text>

            {mode === "failed" && (
              <>
                <Text style={{ color: COLORS.text, fontWeight: "700", marginTop: SPACING.md }}>¿Por qué no se entregó?</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACING.xs, marginTop: SPACING.xs }}>
                  {FAILED_REASONS.map(([code, label]) => (
                    <Chip
                      key={code}
                      selected={reason === code}
                      onPress={() => setReason(code)}
                      style={{ backgroundColor: reason === code ? COLORS.primarySoft : COLORS.bg }}
                    >
                      {label}
                    </Chip>
                  ))}
                </View>
                <Text style={{ color: COLORS.muted, fontSize: 12, marginTop: SPACING.xs }}>
                  El dinero se devuelve a la oficina. Ellos deciden si se intenta otra vez o si se anula.
                </Text>
              </>
            )}

            <TextInput
              mode="outlined"
              label={mode === "failed" ? (reason === "OTRO" ? "Explicá qué pasó" : "Nota (opcional)") : "Notas de la entrega (opcional)"}
              value={notes}
              onChangeText={setNotes}
              multiline
              style={{ backgroundColor: COLORS.card, marginTop: SPACING.md }}
              outlineStyle={{ borderRadius: RADIUS.md }}
            />

            <Text style={{ color: COLORS.text, fontWeight: "700", marginTop: SPACING.md }}>
              {mode === "failed"
                ? "Fotos (opcional)"
                : listTypes.length
                  ? `Fotos de la entrega${missingTypes.length ? ` (faltan ${missingTypes.length} obligatorias)` : ""}`
                  : `Fotos de la entrega${imageRequired === true ? " (obligatoria, al menos una)" : imageRequired === false ? " (opcional)" : ""}`}
            </Text>
            <Text style={{ color: COLORS.muted, fontSize: 12 }}>
              {mode === "failed"
                ? "Por ejemplo, la casa o el negocio cerrado."
                : "Evidencia de que le entregaste el dinero al cliente: el recibido, la firma o el dinero en la mano."}
            </Text>

            {/* Lista de fotos de la empresa: un renglón por foto, con su indicación. */}
            {listTypes.map((t) => {
              const photo = photos.find((p) => p.typeId === t.id);
              const required = t.is_mandatory && listRequired;
              return (
                <View key={t.id} style={styles.typeRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: COLORS.text, fontWeight: "700" }}>{t.title}</Text>
                    <Text style={{ color: required && !photo ? COLORS.danger : COLORS.muted, fontSize: 12 }}>
                      {photo ? "Lista" : required ? "Obligatoria" : "Opcional"}
                    </Text>
                    {!!t.description && <Text style={{ color: COLORS.muted, fontSize: 12 }}>{t.description}</Text>}
                  </View>
                  {photo && (
                    <View style={styles.thumbWrap}>
                      <Image source={{ uri: photo.uri }} style={styles.thumb} />
                      <IconButton
                        icon="close-circle"
                        size={22}
                        iconColor={COLORS.danger}
                        style={styles.thumbRemove}
                        onPress={() => setPhotos((list) => list.filter((p) => p.typeId !== t.id))}
                        accessibilityLabel={`Quitar foto: ${t.title}`}
                      />
                    </View>
                  )}
                  <IconButton
                    icon={photo ? "camera-retake-outline" : "camera-outline"}
                    mode="outlined"
                    iconColor={COLORS.primary}
                    disabled={!photo && photos.length >= maxPhotos}
                    onPress={() => capturePhoto(t.id)}
                    accessibilityLabel={`${photo ? "Repetir" : "Tomar"} foto: ${t.title}`}
                  />
                </View>
              );
            })}

            {loosePhotos.length > 0 && (
              <View style={styles.photosRow}>
                {loosePhotos.map(({ p, i }) => (
                  <View key={`${p.uri}-${i}`} style={styles.thumbWrap}>
                    <Image source={{ uri: p.uri }} style={styles.thumb} />
                    <IconButton
                      icon="close-circle"
                      size={22}
                      iconColor={COLORS.danger}
                      style={styles.thumbRemove}
                      onPress={() => setPhotos((list) => list.filter((_, j) => j !== i))}
                      accessibilityLabel="Quitar foto"
                    />
                  </View>
                ))}
              </View>
            )}

            <Button
              mode="outlined"
              icon="camera-outline"
              onPress={() => capturePhoto()}
              disabled={photos.length >= maxPhotos - missingTypes.length}
              style={{ marginTop: SPACING.sm, borderRadius: RADIUS.md, alignSelf: "flex-start" }}
            >
              {listTypes.length ? `Otra foto (${photos.length}/${maxPhotos})` : photos.length ? `Agregar otra foto (${photos.length}/${maxPhotos})` : isGalleryAllowed() ? "Agregar foto" : "Tomar foto"}
            </Button>

            <HelperText type="error" visible={!!modalError}>{modalError}</HelperText>

            <Button
              mode="contained"
              onPress={mode === "failed" ? confirmNotDelivered : confirmDelivery}
              loading={saving}
              disabled={saving}
              buttonColor={mode === "failed" ? COLORS.danger : undefined}
              style={{ marginTop: SPACING.md, borderRadius: RADIUS.md }}
              contentStyle={{ height: 46 }}
            >
              {mode === "failed" ? "Reportar no entregado" : "Confirmar entrega"}
            </Button>
          </KeyboardAwareScroll>
        </Modal>
      </Portal>
    </SafeAreaView>
  );
}
