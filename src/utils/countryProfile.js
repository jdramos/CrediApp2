// Perfil de país de la empresa (tenants.country_code; lo escoge el
// superadmin). El servidor lo manda en el login como tenant.country
// (utils/countryProfiles.js del backend) y queda guardado con la sesión, así
// que funciona sin señal. Aquí hay una copia de respaldo por si una sesión
// guardada todavía no lo trae: sin país, Nicaragua, como funcionaba todo antes.
// Mantener igual a src/utils/countryProfile.js de la web.

const PROFILES = {
  NI: {
    code: "NI",
    name: "Nicaragua",
    iso3: "NIC",
    locale: "es-NI",
    currency: { code: "NIO", symbol: "C$", name: "Córdobas", words: "CÓRDOBAS" },
    denominations: [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.5, 0.25, 0.1, 0.05],
    centralBank: "Banco Central de Nicaragua",
    capital: "Managua",
    dollarized: false,
    phone: { prefix: "505", digits: 8, mobilePattern: "^[578]\\d{7}$" },
    idDocument: { label: "Cédula", example: "001-150190-0002A", maxLength: 16, hasBirthDate: true, enforceCheckDigit: false },
  },
  HN: {
    code: "HN",
    name: "Honduras",
    iso3: "HND",
    locale: "es-HN",
    currency: { code: "HNL", symbol: "L", name: "Lempiras", words: "LEMPIRAS" },
    denominations: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05],
    centralBank: "Banco Central de Honduras",
    capital: "Tegucigalpa",
    dollarized: false,
    phone: { prefix: "504", digits: 8, mobilePattern: "^[3-9]\\d{7}$" },
    idDocument: { label: "DNI", example: "0801-1990-12345", maxLength: 15, hasBirthDate: false, enforceCheckDigit: false },
  },
  GT: {
    code: "GT",
    name: "Guatemala",
    iso3: "GTM",
    locale: "es-GT",
    currency: { code: "GTQ", symbol: "Q", name: "Quetzales", words: "QUETZALES" },
    denominations: [200, 100, 50, 20, 10, 5, 1, 0.5, 0.25, 0.1, 0.05, 0.01],
    centralBank: "Banco de Guatemala",
    capital: "Ciudad de Guatemala",
    dollarized: false,
    phone: { prefix: "502", digits: 8, mobilePattern: "^[3458]\\d{7}$" },
    idDocument: { label: "DPI", example: "1234 56789 0101", maxLength: 15, hasBirthDate: false, enforceCheckDigit: false },
  },
  // En El Salvador el dólar es la moneda local (dollarized): no hay moneda
  // extranjera, tipo de cambio ni compraventa de divisas.
  SV: {
    code: "SV",
    name: "El Salvador",
    iso3: "SLV",
    locale: "es-SV",
    currency: { code: "USD", symbol: "$", name: "Dólares", words: "DÓLARES" },
    denominations: [100, 50, 20, 10, 5, 1, 0.25, 0.1, 0.05, 0.01],
    centralBank: "Banco Central de Reserva de El Salvador",
    capital: "San Salvador",
    dollarized: true,
    phone: { prefix: "503", digits: 8, mobilePattern: "^[567]\\d{7}$" },
    idDocument: { label: "DUI", example: "01234567-8", maxLength: 10, hasBirthDate: false, enforceCheckDigit: false },
  },
};

export const DEFAULT_COUNTRY = "NI";

export const normalizeCountryCode = (code) => {
  const value = String(code ?? "").trim().toUpperCase();
  return PROFILES[value] ? value : DEFAULT_COUNTRY;
};

// Perfil del país por código ("NI", "HN", "GT", "SV").
export const countryProfileByCode = (code) => PROFILES[normalizeCountryCode(code)];

// Perfil del país de la empresa de la sesión (useAuth().tenant). Lo que manda
// el servidor tiene prioridad sobre la copia local.
export const getCountryProfile = (tenant) => {
  const base = countryProfileByCode(tenant?.country?.code || tenant?.country_code);
  const fromServer = tenant?.country && typeof tenant.country === "object" ? tenant.country : null;
  if (!fromServer || normalizeCountryCode(fromServer.code) !== base.code) return base;
  return {
    ...base,
    ...fromServer,
    currency: { ...base.currency, ...(fromServer.currency || {}) },
    phone: { ...base.phone, ...(fromServer.phone || {}) },
    idDocument: { ...base.idDocument, ...(fromServer.idDocument || {}) },
    denominations: Array.isArray(fromServer.denominations) && fromServer.denominations.length ? fromServer.denominations : base.denominations,
  };
};

// Celular local del país -> enlace de WhatsApp, o null si no parece celular.
// Acepta el número con o sin el código de país.
export const whatsappUrlFor = (phone, profile = countryProfileByCode(DEFAULT_COUNTRY)) => {
  const { prefix, digits: length, mobilePattern } = profile.phone;
  const digits = String(phone || "").replace(/\D/g, "");
  const local = digits.length === prefix.length + length && digits.startsWith(prefix) ? digits.slice(prefix.length) : digits;
  return new RegExp(mobilePattern).test(local) ? `https://wa.me/${prefix}${local}` : null;
};

// País de la sesión abierta: SessionContext lo fija al iniciar o restaurar la
// sesión, para las funciones que no reciben la sesión (contacto, formulario).
let current = PROFILES[DEFAULT_COUNTRY];
export const setCurrentCountry = (tenant) => {
  current = getCountryProfile(tenant);
};
export const currentCountry = () => current;

// Moneda local de la sesión: "C$" / "Córdobas", "L" / "Lempiras", "Q" / "Quetzales" o "$" / "Dólares".
export const localSymbol = () => current.currency.symbol;
export const localCurrencyName = () => current.currency.name;
// ¿Hay moneda extranjera? En El Salvador el dólar es la moneda local: sin
// cobro en dólares ni conteo de dólares en el cierre.
export const hasForeignCurrency = () => !current.dollarized;

export const SUPPORTED_COUNTRIES = Object.values(PROFILES).map(({ code, name }) => ({ code, name }));
