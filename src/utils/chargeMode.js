// Comisión, cargos administrativos y deducción: se capturan como monto fijo o como % del monto del crédito
// (igual que la web, AmountOrPercentageField). El servidor guarda el % (fee_percentage, other_charges_percentage,
// deduction_percentage) y, si el aprobador baja el monto, recalcula el cargo. Sin dependencias: se prueba en Node.

export const CHARGE_MODES = { AMOUNT: "amount", PERCENT: "percentage" };

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => {
  const x = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(x) ? x : 0;
};

// Mientras se escribe: solo dígitos y un punto, hasta 4 decimales y máximo 100.
export function sanitizePercent(text) {
  const clean = String(text ?? "").replace(/,/g, ".").replace(/[^\d.]/g, "");
  const dot = clean.indexOf(".");
  const out = dot === -1 ? clean : `${clean.slice(0, dot)}.${clean.slice(dot + 1).replace(/\./g, "").slice(0, 4)}`;
  return num(out) > 100 ? "100" : out;
}

// Monto del cargo en moneda: monto del crédito × %.
export const amountFromPercent = (loanAmount, percent) => round2((num(loanAmount) * num(percent)) / 100);

// Al pasar de monto a %: el % que da ese mismo monto ("" si no se puede calcular).
export function percentFromAmount(loanAmount, chargeAmount) {
  const base = num(loanAmount);
  const charge = num(chargeAmount);
  if (!(base > 0) || !(charge > 0)) return "";
  return String(Math.round((charge / base) * 1000000) / 10000);
}

// Lo que viaja al servidor: el % solo en modo porcentaje (null = monto fijo).
export const percentForPayload = (mode, percent) => (mode === CHARGE_MODES.PERCENT ? num(percent) : null);

// Modo y % con que se abre un crédito ya guardado (la columna *_percentage no es null cuando se capturó en %).
export function modeFromSaved(savedPercent) {
  const has = savedPercent !== null && savedPercent !== undefined && String(savedPercent).trim() !== "";
  return has
    ? { mode: CHARGE_MODES.PERCENT, percent: String(Number(savedPercent)) }
    : { mode: CHARGE_MODES.AMOUNT, percent: "" };
}
