import { credimasterGet, credimasterPost } from "./credimasterClient";

// Caja desde la app (dueño 03/12/2026): ver el saldo de una caja y registrar
// ingresos/egresos, igual que Caja → Movimientos de la web.

// Cajas activas — permiso caja.ver; el servidor limita a las sucursales del usuario.
export const getCashRegisters = (token) => credimasterGet("/api/caja/registers?status=ACTIVA", token);

// Estado de cuenta de la caja: { opening_balance, movements[{ entry_date, description,
// debit, credit, balance, source_label? }], closing_balance } — permiso caja.ver.
export const getCashRegisterStatement = (token, registerId, { startDate, endDate } = {}) => {
  const qs = new URLSearchParams(
    Object.entries({ start_date: startDate, end_date: endDate }).filter(([, v]) => v),
  ).toString();
  return credimasterGet(`/api/caja/registers/${registerId}/statement${qs ? `?${qs}` : ""}`, token);
};

// Cuentas contables de movimiento (solo si la empresa tiene contabilidad) — la contrapartida del movimiento.
export const getMovementAccounts = async (token) => {
  const res = await credimasterGet("/api/accounting/accounts?is_active=1", token);
  const list = Array.isArray(res) ? res : res?.data || [];
  return list.filter((a) => Number(a.is_movement) === 1);
};

// Ingreso o egreso de caja — permiso caja.movimientos.registrar; día de la sucursal abierto.
// Sin contabilidad va el monto; con contabilidad, una línea con la cuenta contrapartida
// (en un ingreso la cuenta se acredita; en un egreso, se debita) y la caja se mueve por el neto.
// `denominations`: { NIO: { "500": 2 } } cuando se cuentan los billetes.
export const createCashMovement = (token, { registerId, type, date, description, amount, accountId, denominations }) =>
  credimasterPost(
    "/api/caja/movements",
    {
      cash_register_id: registerId,
      movement_type: type,
      movement_date: date,
      description,
      ...(accountId
        ? { lines: [{ account_id: accountId, debit: type === "EGRESO" ? amount : 0, credit: type === "INGRESO" ? amount : 0 }] }
        : { amount }),
      ...(denominations ? { denominations } : {}),
    },
    token,
  );
