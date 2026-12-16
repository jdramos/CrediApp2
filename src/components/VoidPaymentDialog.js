import React, { useContext, useEffect, useState } from "react";
import { Alert } from "react-native";
import { Portal, Dialog, Text, TextInput, Button, HelperText } from "react-native-paper";
import { SessionContext } from "../auth/SessionContext";
import { voidPayment } from "../api/paymentApi";
import { isNetworkError } from "../api/credimasterClient";
import { money } from "../utils/format";
import { formatReceiptNumber } from "../utils/receipt";
import { COLORS } from "../theme/colors";

const MIN_REASON = 5; // el mismo mínimo que exige el servidor

// Anular un pago ya registrado (PUT /api/payments/:id). `payment` es { id, amount, detail }
// o null (cerrado). El pago no se borra: queda anulado con el motivo en la bitácora.
// Solo con conexión: no se encola.
export default function VoidPaymentDialog({ payment, onDismiss, onDone }) {
  const { session } = useContext(SessionContext);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setReason("");
    setError("");
    setBusy(false);
  }, [payment?.id]);

  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await voidPayment(session.token, payment.id, reason.trim());
      onDismiss();
      Alert.alert("Pago anulado", res?.balances_warning || "El pago quedó anulado.");
      onDone?.();
    } catch (e) {
      setError(
        isNetworkError(e)
          ? "Sin conexión: para anular un pago se necesita señal. Revise antes de volver a intentar."
          : e?.message || "No se pudo anular el pago.",
      );
      setBusy(false);
    }
  };

  return (
    <Portal>
      <Dialog visible={!!payment} onDismiss={busy ? undefined : onDismiss}>
        <Dialog.Title>Anular pago</Dialog.Title>
        <Dialog.Content>
          {!!payment && (
            <Text style={{ color: COLORS.text, fontWeight: "700" }}>
              Recibo {formatReceiptNumber(payment.id)} · {money(payment.amount)}
              {payment.detail ? `\n${payment.detail}` : ""}
            </Text>
          )}
          <Text style={{ color: COLORS.muted, marginVertical: 8 }}>
            El saldo del crédito vuelve a como estaba antes de este pago. No se puede deshacer.
          </Text>
          <TextInput
            mode="outlined"
            label="Motivo de la anulación"
            value={reason}
            onChangeText={setReason}
            maxLength={300}
            multiline
          />
          <HelperText type={error ? "error" : "info"} visible>
            {error || `Mínimo ${MIN_REASON} letras.`}
          </HelperText>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss} disabled={busy}>Cancelar</Button>
          <Button
            textColor={COLORS.danger}
            loading={busy}
            disabled={busy || reason.trim().length < MIN_REASON}
            onPress={confirm}
          >
            Anular pago
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}
