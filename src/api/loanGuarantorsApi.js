import { credimasterDelete, credimasterGet, credimasterPost } from "./credimasterClient";

// Fiadores del crédito. El fiador es un cliente marcado como Fiador o Ambos
// (Art. 48 CD-CONAMI-070-01OCT07-2025), no un texto libre.

// Clientes que se pueden elegir como fiador (los que el usuario puede ver) — permiso creditos.ver.
export const getGuarantorCandidates = (token) => credimasterGet("/api/loans/guarantor-candidates", token);

// Fiadores ya vinculados a una solicitud — permiso creditos.ver.
export const getLoanGuarantors = (token, loanId) => credimasterGet(`/api/loans/${loanId}/guarantors`, token);

// Vincula / quita un fiador de una solicitud en borrador o pendiente — permiso creditos.editar.
export const addLoanGuarantor = (token, loanId, customerId) =>
  credimasterPost(`/api/loans/${loanId}/guarantors`, { customer_id: customerId }, token);
export const removeLoanGuarantor = (token, guarantorId) => credimasterDelete(`/api/loans/guarantors/${guarantorId}`, token);
