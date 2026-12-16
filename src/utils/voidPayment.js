import { todayISO } from "./date";

// Quién puede anular un pago desde la app: los mismos permisos que la web (el servidor
// los vuelve a exigir). `pagos.revertir` para pagos de hoy; los de un día anterior (día
// ya cerrado) además `pagos.revertir.dias_cerrados`. El administrador (rol 1) siempre.
export function canVoidPayment(session, paymentDate) {
  if (Number(session?.user?.role_id) === 1) return true;
  const perms = session?.permissions || [];
  if (!perms.includes("pagos.revertir")) return false;
  const date = String(paymentDate || "").slice(0, 10);
  if (date && date < todayISO()) return perms.includes("pagos.revertir.dias_cerrados");
  return true;
}
