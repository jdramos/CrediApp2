import { credimasterGet, credimasterPost, credimasterPut } from "./credimasterClient";

// Bandeja de aprobación del usuario actual (el backend identifica al
// aprobador por el token, no hace falta mandar el userId) — permiso
// aprobaciones.ver. Por defecto solo trae pendientes.
export const getApprovalInbox = (token, params = {}) => {
  const qs = new URLSearchParams(params).toString();
  return credimasterGet(`/api/approval-inbox${qs ? `?${qs}` : ""}`, token);
};

// Aprueba o rechaza una solicitud puntual (approval_id, no loan_id).
// Permiso aprobaciones.creditos.aprobar / aprobaciones.creditos.rechazar
// — el backend acepta cualquiera de los dos para este mismo endpoint,
// así que la distinción aprobar/rechazar la marca el `status` enviado,
// no el permiso; por eso la gateamos por separado del lado del cliente.
// deduction (opcional): deducción al desembolsar que fija el aprobador (agregarla si el gestor la olvidó o
// cambiarla); vacío = la de la solicitud. Cambiarla exige comentario.
export const decideApproval = (token, approvalId, { status, amount, term, interest_rate, deduction, comment }) =>
  credimasterPut(`/api/approvals/${approvalId}`, { status, amount, term, interest_rate, deduction, comment }, token);

// Historial de aprobaciones de un crédito (quién, estado, fecha de
// decisión, comentario) — permiso aprobaciones.ver. Respuesta plana.
export const getLoanApprovalHistory = (token, loanId) =>
  credimasterGet(`/api/approvals/${loanId}`, token);

// Condiciones de la solicitud tal como las ve el aprobador (monto, plazo, tasa,
// frecuencia, cargos: comisión, otros cargos, deducción y seguro; cuota estimada e
// interés total). Con `{}` devuelve lo solicitado/vigente sin cambiar nada —
// permiso aprobaciones.creditos.aprobar y ser el aprobador asignado.
export const previewApprovalTerms = (token, approvalId, body = {}) =>
  credimasterPost(`/api/approvals/${approvalId}/preview-terms`, body, token);
