import { credimasterGet, credimasterPut, credimasterUpload } from "./credimasterClient";
import { buildImagesFormData } from "../utils/imagePicker";
import { cachedFetch } from "../offline/cache";

// Entregas pendientes asignadas a este usuario como delivery_agent —
// permiso especial.creditos.entregar. Solo créditos ya desembolsados
// (DESEMBOLSADO) que todavía no se marcaron como entregados.
export const getPendingDeliveries = (token) =>
  credimasterGet("/api/loans/remittances/pending-delivery", token);

// Máximo de fotos por entrega (el backend rechaza más).
export const MAX_DELIVERY_PHOTOS = 5;

// Lista de fotos que la empresa pide en la entrega (2026-12-15), activas y en orden:
// { types: [{ id, title, description, is_mandatory }], max }. Se guarda para usarla sin
// señal. Vacía = fotos sueltas como antes (también con un servidor que aún no la tiene).
export const getDeliveryPhotoTypes = async (token, userId) => {
  const { data: res } = await cachedFetch(`${userId}:deliveryPhotoTypes`, () => credimasterGet("/api/delivery-photo-types", token));
  return { types: Array.isArray(res?.data) ? res.data : [], max: Number(res?.max_photos) || MAX_DELIVERY_PHOTOS };
};

// Marca un desembolso como entregado, con las fotos de evidencia (al menos una
// si la política delivery_image_required está activa — el backend valida eso,
// acá solo se manda lo que haya). Campo de archivos: "images" (no "file", a
// diferencia de garantías/documentos de cliente).
//
// `deliveredAtDevice` (ISO): hora REAL de la entrega, solo cuando se envía desde la cola sin señal
// (offline/syncManager.js). El servidor la usa como hora de entrega, acotada (utils/deliveryRealTime.js).
// `photoTypes`: id de la lista de fotos por archivo, en el mismo orden (null = otra foto).
// Solo se manda cuando la empresa tiene lista; el servidor exige las obligatorias.
export const markDelivered = (token, loanId, { deliveryNotes, files = [], photoTypes, deliveredAtDevice } = {}) => {
  if (files.length) {
    const form = buildImagesFormData(
      files,
      { delivery_notes: deliveryNotes, delivered_at_device: deliveredAtDevice, photo_types: photoTypes ? JSON.stringify(photoTypes) : undefined },
      "images",
    );
    return credimasterUpload(`/api/loans/${loanId}/remittance/deliver`, form, token, "PUT");
  }
  return credimasterPut(
    `/api/loans/${loanId}/remittance/deliver`,
    { delivery_notes: deliveryNotes || null, ...(photoTypes ? { photo_types: photoTypes } : {}), ...(deliveredAtDevice ? { delivered_at_device: deliveredAtDevice } : {}) },
    token,
  );
};

// «No se pudo entregar» (2026-11-10): el desembolsador reporta que no logró
// entregar el dinero. `reasonCode`: CLIENTE_AUSENTE | CLIENTE_DESISTE |
// DIRECCION_INCORRECTA | OTRO («Otro» exige la nota). Fotos opcionales. La
// entrega sale de sus pendientes y la oficina decide si se reprograma o si
// recibe el dinero y anula el desembolso.
export const reportNotDelivered = (token, loanId, { reasonCode, notes, files = [], deliveredAtDevice } = {}) => {
  if (files.length) {
    const form = buildImagesFormData(files, { reason_code: reasonCode, notes, delivered_at_device: deliveredAtDevice }, "images");
    return credimasterUpload(`/api/loans/${loanId}/remittance/not-delivered`, form, token, "PUT");
  }
  return credimasterPut(
    `/api/loans/${loanId}/remittance/not-delivered`,
    { reason_code: reasonCode, notes: notes || null, ...(deliveredAtDevice ? { delivered_at_device: deliveredAtDevice } : {}) },
    token,
  );
};
