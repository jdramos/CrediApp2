// Documento de identidad principal del país de la empresa (tipo de documento
// 1): cédula nicaragüense, DNI hondureño, DPI guatemalteco o DUI salvadoreño.
// Mantener igual a utils/nationalId.js del backend (el servidor lo vuelve a
// validar al guardar) y a src/utils/nationalId.js de la web.
import { cedulaError, FORMAT_MESSAGE as NI_FORMAT_MESSAGE } from "./nicaraguanId";
import { normalizeCountryCode, countryProfileByCode } from "./countryProfile";

// Quita espacios y guiones: "0801-1990-12345" -> "0801199012345".
const compactId = (value) => String(value ?? "").replace(/[\s-]/g, "");

// ---------------------------------------------------------------- Honduras
// Municipios por departamento de Honduras (db/data/HN/municipios.json del backend).
export const HN_MUNICIPALITIES_PER_DEPARTMENT = {
  1: 8, 2: 10, 3: 21, 4: 23, 5: 12, 6: 16, 7: 19, 8: 28, 9: 6,
  10: 17, 11: 4, 12: 19, 13: 28, 14: 16, 15: 23, 16: 28, 17: 9, 18: 11,
};

const HN_DNI_RE = /^(\d{2})(\d{2})(\d{4})(\d{5})$/;
export const HN_FORMAT_MESSAGE =
  "El DNI debe tener 13 dígitos: 4 del departamento y municipio, 4 del año y 5 del registro (p. ej. 0801-1990-12345).";

export const normalizeHondurasDni = compactId;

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

// --------------------------------------------------------------- Guatemala
// Municipios por departamento de Guatemala (db/data/GT/municipios.json del
// backend). DPI (CUI): 8 de correlativo, 1 verificador, 2 del departamento y
// 2 del municipio de nacimiento.
export const GT_MUNICIPALITIES_PER_DEPARTMENT = {
  1: 17, 2: 8, 3: 16, 4: 16, 5: 14, 6: 14, 7: 19, 8: 8, 9: 24, 10: 21, 11: 9,
  12: 30, 13: 33, 14: 21, 15: 8, 16: 17, 17: 14, 18: 5, 19: 11, 20: 11, 21: 7, 22: 17,
};

const GT_DPI_RE = /^(\d{8})(\d)(\d{2})(\d{2})$/;
export const GT_FORMAT_MESSAGE =
  "El DPI debe tener 13 dígitos: 8 del correlativo, 1 verificador, 2 del departamento y 2 del municipio (p. ej. 1234 56789 0101).";

// Verificador del CUI (no oficial): 8 primeros dígitos por los pesos 2 a 9, módulo 11.
export const guatemalaDpiCheckDigit = (first8) => {
  const sum = [...first8].reduce((acc, digit, i) => acc + Number(digit) * (i + 2), 0);
  const mod = sum % 11;
  return mod === 10 ? null : mod;
};

export function guatemalaDpiError(value, { enforceCheckDigit = countryProfileByCode("GT").idDocument.enforceCheckDigit } = {}) {
  const m = GT_DPI_RE.exec(compactId(value));
  if (!m) return GT_FORMAT_MESSAGE;
  const department = Number(m[3]);
  const municipality = Number(m[4]);
  const maxMunicipality = GT_MUNICIPALITIES_PER_DEPARTMENT[department];
  if (!maxMunicipality) return "Los dígitos 10 y 11 del DPI deben ser un departamento de Guatemala (01 a 22).";
  if (municipality < 1 || municipality > maxMunicipality) {
    return `Los 2 últimos dígitos del DPI deben ser un municipio del departamento ${m[3]} (01 a ${String(maxMunicipality).padStart(2, "0")}).`;
  }
  if (enforceCheckDigit && guatemalaDpiCheckDigit(m[1]) !== Number(m[2])) {
    return "El dígito verificador del DPI (el 9.º) no coincide. Revise el número.";
  }
  return null;
}

// ------------------------------------------------------------- El Salvador
const SV_DUI_RE = /^(\d{8})(\d)$/;
export const SV_FORMAT_MESSAGE = "El DUI debe tener 9 dígitos: 8 del número y 1 verificador (p. ej. 01234567-8).";

// Verificador del DUI (no oficial): pesos 9 a 2; verificador = (10 - suma mod 10) mod 10.
export const salvadorDuiCheckDigit = (first8) => {
  const sum = [...first8].reduce((acc, digit, i) => acc + Number(digit) * (9 - i), 0);
  return (10 - (sum % 10)) % 10;
};

export function salvadorDuiError(value, { enforceCheckDigit = countryProfileByCode("SV").idDocument.enforceCheckDigit } = {}) {
  const m = SV_DUI_RE.exec(compactId(value));
  if (!m) return SV_FORMAT_MESSAGE;
  if (/^0+$/.test(m[1])) return SV_FORMAT_MESSAGE;
  if (enforceCheckDigit && salvadorDuiCheckDigit(m[1]) !== Number(m[2])) {
    return "El dígito verificador del DUI (el último) no coincide. Revise el número.";
  }
  return null;
}

// ------------------------------------------------------------------ Mapa
// format: número con guiones o espacios para documentos impresos.
const VALIDATORS = {
  NI: {
    error: (value, birthDate) => cedulaError(value, birthDate),
    formatMessage: NI_FORMAT_MESSAGE,
    format: (raw) => {
      const compact = compactId(raw).toUpperCase();
      return /^\d{13}[A-Z]$/.test(compact) ? `${compact.slice(0, 3)}-${compact.slice(3, 9)}-${compact.slice(9)}` : raw;
    },
  },
  HN: {
    error: (value) => hondurasDniError(value),
    formatMessage: HN_FORMAT_MESSAGE,
    format: (raw) => {
      const digits = compactId(raw);
      return /^\d{13}$/.test(digits) ? `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}` : raw;
    },
  },
  GT: {
    error: (value) => guatemalaDpiError(value),
    formatMessage: GT_FORMAT_MESSAGE,
    format: (raw) => {
      const digits = compactId(raw);
      return /^\d{13}$/.test(digits) ? `${digits.slice(0, 4)} ${digits.slice(4, 9)} ${digits.slice(9)}` : raw;
    },
  },
  SV: {
    error: (value) => salvadorDuiError(value),
    formatMessage: SV_FORMAT_MESSAGE,
    format: (raw) => {
      const digits = compactId(raw);
      return /^\d{9}$/.test(digits) ? `${digits.slice(0, 8)}-${digits.slice(8)}` : raw;
    },
  },
};

// Mensaje de error o null si el documento es válido para el país.
export function idDocumentError(countryCode, value, birthDate) {
  return VALIDATORS[normalizeCountryCode(countryCode)].error(value, birthDate);
}

export const idDocumentFormatMessage = (countryCode) => VALIDATORS[normalizeCountryCode(countryCode)].formatMessage;

// Número con guiones para documentos impresos: cédula 000-000000-0000X, DNI
// 0000-0000-00000, DPI 0000 00000 0000, DUI 00000000-0. Lo que no tiene la
// forma del documento del país se deja igual.
export function formatIdDocument(countryCode, value) {
  const raw = String(value ?? "").trim();
  return VALIDATORS[normalizeCountryCode(countryCode)].format(raw);
}
