import { credimasterGet, credimasterPost, credimasterUpload } from "./credimasterClient";
import { buildImageFormData } from "../utils/imagePicker";

// Cartera de créditos asignada al cobrador vinculado al usuario logueado
// (users.collector_id) — permiso pagos.ver. Si el usuario no está
// vinculado a ningún cobrador, la respuesta trae data: [] y un mensaje.
export const getAssignedLoans = (token, params = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ).toString();
  return credimasterGet(`/api/collections/assigned${qs ? `?${qs}` : ""}`, token);
};

// Gestores cuya cartera puede ver el usuario como supervisor (los que tiene
// asignados y el suyo; todos si es administrador) — permiso
// creditos.productividad.ver. Para el selector de "Mi cartera".
export const getPortfolioCollectors = (token) => credimasterGet("/api/collections/productivity/collectors", token);

// Registra una gestión de cobranza (bitácora real, tabla
// collection_actions) — permiso cobranza.gestionar. Mismos campos y mismos
// códigos (action_type/result/stage) que la bitácora web
// (CollectionsWorklist.jsx), para que una gestión registrada desde el
// celular se vea igual en los dos lados.
// `action_date` es opcional (default: hoy) para poder fijarlo al momento
// real de la gestión cuando se encola sin conexión y se sincroniza horas
// después — ver ClientPortfolioScreen.js::saveGestion y
// offline/syncManager.js.
// `visit_lat`/`visit_lng` son opcionales (si el cobrador negó el permiso de
// ubicación, el backend igual registra la gestión sin coordenadas) — el
// backend las compara contra la casa/negocio guardados del cliente para
// poder verificar si realmente estuvo ahí.
export const logVisit = (
  token,
  { loan_id, action_type, action_date, result, stage, notes, promised_amount, promised_date, next_action_date, visit_lat, visit_lng, client_reference_id } = {},
) =>
  credimasterPost(
    "/api/collections/actions",
    {
      loan_id,
      action_type: action_type || "VISIT",
      action_date: action_date || new Date().toISOString().slice(0, 10),
      result: result || undefined,
      stage: stage || "PREVENTIVE",
      notes: notes || undefined,
      promised_amount: promised_amount || undefined,
      promised_date: promised_date || undefined,
      next_action_date: next_action_date || undefined,
      visit_lat,
      visit_lng,
      // Identifica la gestión: el servidor no la graba dos veces (doble toque o reintento de la cola).
      client_reference_id: client_reference_id || undefined,
    },
    token,
  );

// Vista de supervisor: ranking de cobradores de MIS sucursales (cobrado vs
// meta, mora, riesgo, visitas) — permiso creditos.productividad.ver.
// `period`: today | week | month (default month).
export const getTeamProductivity = (token, { period, branch_id } = {}) => {
  const qs = new URLSearchParams(
    Object.entries({ period, branch_id }).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ).toString();
  return credimasterGet(`/api/collections/team-productivity${qs ? `?${qs}` : ""}`, token);
};

// Historial DIARIO de los cobradores del supervisor: cómo quedó cada cierre (cartera, mora, vencido).
export const getTeamHistory = (token, { days, branch_id } = {}) => {
  const qs = new URLSearchParams(
    Object.entries({ days, branch_id }).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ).toString();
  return credimasterGet(`/api/collections/team-history${qs ? `?${qs}` : ""}`, token);
};

// Detalle de un cobrador (vista de supervisor): créditos en mora con su
// categoría, visitas con verificación GPS y pagos del período — mismo
// permiso y alcance de sucursales que getTeamProductivity.
// `overdueOffset` > 0 pide solo la siguiente página de créditos en mora (de a 20):
// responde { overdue_loans } sin el resto del detalle.
export const getTeamCollectorDetail = (token, collectorId, period, overdueOffset = 0) => {
  const qs = [period ? `period=${period}` : "", overdueOffset > 0 ? `overdue_offset=${overdueOffset}` : ""].filter(Boolean).join("&");
  return credimasterGet(`/api/collections/team-productivity/${collectorId}${qs ? `?${qs}` : ""}`, token);
};

// Productividad de UN cobrador (lo mismo que "Mi productividad", con sus gráficos:
// cobrado de los últimos 7 días, mora por antigüedad, meta del mes) para el
// supervisor — permiso creditos.productividad.ver y solo cobradores a su cargo.
export const getCollectorProductivity = (token, collectorId) =>
  credimasterGet(`/api/collections/productivity/${collectorId}`, token);

// Cierre del día del cobrador (cobrado por forma de pago, efectivo a
// entregar, custodia acumulada) — permiso pagos.ver. `date` YYYY-MM-DD,
// opcional (default hoy).
export const getMyDayClose = (token, date) =>
  credimasterGet(`/api/collections/my-day-close${date ? `?date=${date}` : ""}`, token);

// Guarda el cierre del día con el conteo por denominación ({ NIO: {"1000": 2}, USD: {...} }).
// El servidor rechaza el cierre (400 FALTANTE) si lo contado no alcanza lo cobrado en efectivo.
// Con depósito en el banco (`deposit`: { nio, usd, reference, slip }) se manda como
// multipart con la foto de la minuta (obligatoria, campo "file"); sin depósito sigue
// siendo JSON.
export const submitMyDayClose = (token, { date, denominations, notes, deposit }) => {
  if (!deposit) return credimasterPost("/api/collections/my-day-close", { date, denominations, notes }, token);
  const form = buildImageFormData(deposit.slip, {
    date,
    denominations: JSON.stringify(denominations),
    notes,
    deposit_nio: deposit.nio || undefined,
    deposit_usd: deposit.usd || undefined,
    deposit_reference: deposit.reference || undefined,
  });
  return credimasterUpload("/api/collections/my-day-close", form, token);
};

// Cuotas que vencen y promesas por día, de hoy a hoy+N: alimenta los
// recordatorios locales (notifications/reminders.js) — permiso pagos.ver.
export const getMyReminders = (token, days = 7) =>
  credimasterGet(`/api/collections/my-reminders?days=${days}`, token);

// Historial de gestiones de un crédito de MI cartera, con el estado de
// verificación GPS de cada visita — permiso pagos.ver (no cobranza.ver).
export const getMyLoanActions = (token, loanId) =>
  credimasterGet(`/api/collections/my-loans/${loanId}/actions`, token);

// "Mi productividad": resumen de la cartera del cobrador vinculado al usuario
// logueado (saldo, mora, vencidos, PAR, cobrado del día/mes, gestiones) —
// permiso pagos.ver, mismo alcance que getAssignedLoans. Si el usuario no
// está vinculado a un cobrador, la respuesta trae linked: false.
export const getMyProductivity = (token) =>
  credimasterGet("/api/collections/my-productivity", token);

// "Mis cobros": los pagos que registró el cobrador vinculado al usuario en un
// rango (from/to YYYY-MM-DD, default hoy), con resumen del rango completo
// (total, capital/interés, por forma de pago) y paginación (page/pageSize) —
// permiso pagos.ver.
export const getMyPayments = (token, params = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ).toString();
  return credimasterGet(`/api/collections/my-payments${qs ? `?${qs}` : ""}`, token);
};

// Últimos pagos de UN crédito de mi cartera (más recientes primero), con la
// forma de "Mis cobros" para poder abrir el comprobante — permiso pagos.ver.
// Responde { data, total }.
export const getMyLoanPayments = (token, loanId, { limit = 5 } = {}) =>
  credimasterGet(`/api/collections/my-loans/${loanId}/payments?limit=${limit}`, token);

// Créditos en mora agrupados por crédito (más atrasados primero), con cobrador,
// monto vencido, última gestión y promesa — permiso cobranza.ver. `branch_id` y
// `min_days` opcionales. Responde { data, summary }.
export const getWorklist = (token, params = {}) => {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""),
  ).toString();
  return credimasterGet(`/api/collections/worklist${qs ? `?${qs}` : ""}`, token);
};

// "Recuperación del día" del Inicio del gestor: lo cobrado ese día (por omisión hoy) partido en del día, mora, vencido
// y adelantado, más el número de pagos. Si el usuario no está vinculado a un cobrador, la respuesta trae linked: false.
export const getMyRecovery = (token, date) =>
  credimasterGet(`/api/collections/my-recovery${date ? `?date=${encodeURIComponent(date)}` : ""}`, token);
