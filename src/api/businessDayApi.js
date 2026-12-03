import { credimasterGet, credimasterPost } from "./credimasterClient";

// Estado del día operativo de una sucursal (permiso dia.ver) — el backend
// bloquea POST /api/payments y POST /api/loans con HTTP 423 si el día de
// hoy no está abierto o si el día anterior quedó sin cerrar (ver
// middleware/businessDay.js::requireOpenBusinessDay). Esto deja consultar
// ese mismo estado ANTES de intentar la operación, para avisar al
// cobrador de entrada en vez de que se entere recién al fallar el envío.
export const getBusinessDayStatus = (token, branchId) =>
  credimasterGet(`/api/business-day/status/${branchId}`, token);

// ¿Ya existe el saldo (INITIAL/FINAL) de ese día? (permiso balances.ver). Si existe, generarlo
// otra vez lo rehace.
export const balanceExists = (token, branchId, balanceType, balanceDate) =>
  credimasterGet(
    `/api/balances/balance-exist?branch_id=${branchId}&balance_type=${balanceType}&balance_date=${balanceDate}`,
    token,
  );

// Aperturar (INITIAL) o cerrar (FINAL) el día PENDIENTE de la sucursal: es la misma llamada que
// usa la web (generar el saldo abre/cierra el día en un solo paso). Permisos balances.generar y
// dia.aperturar / dia.cerrar; la fecha la fija el servidor (el día pendiente), no el celular.
export const generateDayBalances = (token, { branchId, balanceType, balanceDate }) =>
  credimasterPost(
    "/api/loans/balances",
    { branch_id: branchId, balance_type: balanceType, balance_date: balanceDate },
    token,
  );
