// Documento de identidad principal del país de la empresa (tipo de documento
// 1): cédula nicaragüense o DNI hondureño. Mantener igual a
// utils/nationalId.js del backend (el servidor lo vuelve a validar al guardar).
import { cedulaError, FORMAT_MESSAGE as NI_FORMAT_MESSAGE } from "./nicaraguanId";
import { normalizeCountryCode } from "./countryProfile";

// Municipios por departamento de Honduras (db/data/HN/municipios.json del backend).
export const HN_MUNICIPALITIES_PER_DEPARTMENT = {
  1: 8, 2: 10, 3: 21, 4: 23, 5: 12, 6: 16, 7: 19, 8: 28, 9: 6,
  10: 17, 11: 4, 12: 19, 13: 28, 14: 16, 15: 23, 16: 28, 17: 9, 18: 11,
};

const HN_DNI_RE = /^(\d{2})(\d{2})(\d{4})(\d{5})$/;
export const HN_FORMAT_MESSAGE =
  "El DNI debe tener 13 dígitos: 4 del departamento y municipio, 4 del año y 5 del registro (p. ej. 0801-1990-12345).";

export const normalizeHondurasDni = (value) => String(value ?? "").replace(/[\s-]/g, "");

// Solo la forma: no hay dígito verificador público ni se compara con la fecha de nacimiento.
export function hondurasDniError(value, { currentYear = new Date().getFullYear() } = {}) {
  const m = HN_DNI_RE.exec(normalizeHondurasDni(value));
  if (!m) return HN_FORMAT_MESSAGE;
  const department = Number(m[1]);
  const municipality = Number(m[2]);
  const year = Number(m[3]);
  const maxMunicipality = HN_MUNICIPALITIES_PER_DEPARTMENT[department];
  if (!maxMunicipality) return "Los 2 primeros dígitos del DNI deben ser un departamento de Honduras (01 a 18).";
  if (municipality < 1 || municipality > maxMunicipality) {
    return `Los dígitos 3 y 4 del DNI deben ser un municipio del departamento ${m[1]} (01 a ${String(maxMunicipality).padStart(2, "0")}).`;
  }
  if (year < 1900 || year > currentYear) return `Los dígitos 5 al 8 del DNI deben ser un año entre 1900 y ${currentYear}.`;
  return null;
}

// Mensaje de error o null si el documento es válido para el país.
export function idDocumentError(countryCode, value, birthDate) {
  if (normalizeCountryCode(countryCode) === "HN") return hondurasDniError(value);
  return cedulaError(value, birthDate);
}

export const idDocumentFormatMessage = (countryCode) =>
  normalizeCountryCode(countryCode) === "HN" ? HN_FORMAT_MESSAGE : NI_FORMAT_MESSAGE;

// Número con guiones para documentos impresos: cédula 000-000000-0000X, DNI
// 0000-0000-00000. Lo que no tiene la forma del documento del país se deja igual.
export function formatIdDocument(countryCode, value) {
  const raw = String(value ?? "").trim();
  if (normalizeCountryCode(countryCode) === "HN") {
    const digits = normalizeHondurasDni(raw);
    return /^\d{13}$/.test(digits) ? `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}` : raw;
  }
  const compact = raw.replace(/[\s-]/g, "").toUpperCase();
  return /^\d{13}[A-Z]$/.test(compact) ? `${compact.slice(0, 3)}-${compact.slice(3, 9)}-${compact.slice(9)}` : raw;
}
