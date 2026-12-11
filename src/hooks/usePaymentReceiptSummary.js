import { useEffect, useState } from "react";
import { getPaymentReceiptSummary } from "../api/paymentApi";

// Resumen del crédito para el recibo «resumen» de la app (Dcredit). Devuelve el resumen cuando
// la empresa lo activó y el pago ya está en el servidor; en cualquier otro caso (política apagada,
// pago pendiente de sincronizar, sin señal, servidor sin el endpoint) devuelve null y la pantalla
// dibuja el recibo de siempre.
export default function usePaymentReceiptSummary(token, paymentId) {
  const [summary, setSummary] = useState(null);
  useEffect(() => {
    let alive = true;
    setSummary(null);
    const id = Number(paymentId);
    if (!token || !Number.isInteger(id) || id <= 0) return undefined;
    getPaymentReceiptSummary(token, id)
      .then((res) => {
        if (alive && res?.enabled) setSummary(res);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [token, paymentId]);
  return summary;
}
