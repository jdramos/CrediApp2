import { credimasterGet, credimasterPost } from "./credimasterClient";

// Entrada de soporte (superadmin): lista las empresas, sus usuarios activos y abre la sesión
// de soporte (backend: api/superadmin/supportSessionController.js). `token` es el del superadmin.
export async function supportListTenants(token) {
  const res = await credimasterGet("/api/superadmin/tenants", token);
  const rows = Array.isArray(res) ? res : res?.data || res?.tenants || [];
  return rows;
}

export async function supportListUsers(token, tenantId) {
  const res = await credimasterGet(`/api/superadmin/tenants/${tenantId}/support-users`, token);
  return res?.data || [];
}

// Devuelve la misma respuesta que un login de la empresa (+ `support`).
export const supportOpenSession = (token, tenantId, { level, hours, userId }) =>
  credimasterPost(
    `/api/superadmin/tenants/${tenantId}/support-session`,
    { direct: true, access_level: level, duration_hours: hours, user_id: userId ?? null },
    token,
  );

// Termina la sesión de soporte en el servidor (queda en la bitácora si no fue directa).
export const supportEndSession = (token) => credimasterPost("/api/support-session/end", {}, token);
