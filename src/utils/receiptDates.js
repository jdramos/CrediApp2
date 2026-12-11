// Fechas del recibo «resumen» (formato que pidió Dcredit): "03 NOV 2026", "29 dic 2026" y
// "Mié 09 Dic 2026 17:15". Reciben "AAAA-MM-DD" (con o sin hora).
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

const parse = (iso) => {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) } : null;
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const pad = (n) => String(n).padStart(2, "0");

// "29 dic 2026" ("---" si no hay fecha).
export function shortDate(iso) {
  const p = parse(iso);
  return p ? `${pad(p.d)} ${MONTHS[p.mo - 1]} ${p.y}` : "---";
}

// "03 NOV 2026".
export function shortDateUpper(iso) {
  const p = parse(iso);
  return p ? `${pad(p.d)} ${MONTHS[p.mo - 1].toUpperCase()} ${p.y}` : "---";
}

// "Mié 09 Dic 2026 17:15" (la hora es opcional).
export function paymentStamp(iso, time) {
  const p = parse(iso);
  if (!p) return "---";
  const dow = DAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()];
  return `${dow} ${pad(p.d)} ${cap(MONTHS[p.mo - 1])} ${p.y}${time ? ` ${time}` : ""}`;
}
