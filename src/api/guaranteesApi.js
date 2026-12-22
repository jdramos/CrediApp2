import { credimasterGet, credimasterPost } from "./credimasterClient";

// Garantías del cliente, con disponibilidad ya calculada por el backend
// (is_committed / available_value) — permiso garantias.ver.
export const getCustomerGuarantees = (token, customerId) =>
  credimasterGet(`/api/guarantees/${customerId}`, token);

// Alta de UNA garantía (aditiva) — permiso garantias.insertar, NO
// clientes.editar. Para que el gestor de cobro pueda registrar garantías al
// solicitar el crédito sin poder editar el resto del cliente. Solo CREA; editar
// o borrar garantías sigue yendo por el PUT de cliente (saveCustomerGuarantees).
// La respuesta trae { success, id, guarantee } con la garantía recién creada.
export const createCustomerGuarantee = (token, customerId, guarantee) =>
  credimasterPost(`/api/guarantees/${customerId}`, guarantee, token);
