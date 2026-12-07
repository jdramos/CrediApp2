// Acomoda las líneas del ticket (armadas a 32 letras, 58 mm) al ancho real de
// la impresora. Algunas impresoras imprimen 24 letras por renglón (letra más
// grande): sin esto, cada renglón largo se corta y lo que sobra baja al
// siguiente (Credilix 07/12/2026, recibo de Víctor Rojas). Sin dependencias:
// se puede probar en Node.

export const BASE_WIDTH = 32;
export const WIDTH_OPTIONS = [32, 24];

export const normalizeWidth = (cols) => (WIDTH_OPTIONS.includes(Number(cols)) ? Number(cols) : BASE_WIDTH);

// Parte por palabras conservando la sangría; la continuación lleva 2 espacios más.
export function wrapTo(line, width) {
  const text = String(line ?? "");
  if (text.length <= width) return [text];
  const indent = /^ */.exec(text)[0].slice(0, Math.max(0, width - 8));
  const cont = `${indent}  `;
  const out = [];
  let cur = indent;
  let has = false;
  for (const word of text.trim().split(" ").filter(Boolean)) {
    const next = has ? `${cur} ${word}` : `${cur}${word}`;
    if (next.length <= width || !has) {
      cur = next;
      has = true;
    } else {
      out.push(cur);
      cur = `${cont}${word}`;
    }
  }
  out.push(cur);
  // Una palabra más larga que el renglón se corta a la fuerza.
  return out.flatMap((l) => {
    const parts = [];
    for (let i = 0; i < l.length; i += width) parts.push(l.slice(i, i + width));
    return parts.length ? parts : [""];
  });
}

const centerTo = (text, width) => " ".repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text;

// Una línea armada a 32 → una o más líneas de `width`.
export function fitLine(line, width = BASE_WIDTH) {
  const text = String(line ?? "");
  if (width >= BASE_WIDTH) return wrapTo(text, width);
  const trimmed = text.trim();
  if (!trimmed) return [""];
  // Separadores: «-----» / «=====» al ancho nuevo.
  if (/^([-=_*])\1+$/.test(trimmed) && trimmed.length >= 8) return [trimmed[0].repeat(width)];
  const lead = /^ */.exec(text)[0].length;
  // Dos columnas: «Saldo total anterior    C$2,370.00».
  const cols = /^(\s*)(\S(?:.*?\S)?)\s{2,}(\S(?:.*\S)?)$/.exec(text);
  if (cols) {
    const [, indent, left, right] = cols;
    const l = `${indent.slice(0, 4)}${left}`;
    if (l.length + 1 + right.length <= width) return [l + " ".repeat(width - l.length - right.length) + right];
    return [...wrapTo(l, width), ...wrapTo(right, width).map((r) => " ".repeat(Math.max(0, width - r.length)) + r)];
  }
  // Centrada (la sangría es justo la de centrar a 32): se vuelve a centrar.
  if (lead >= 2 && lead === Math.floor((BASE_WIDTH - trimmed.length) / 2)) {
    return wrapTo(trimmed, width).map((l) => centerTo(l.trim(), width));
  }
  if (text.length <= width) return [text];
  return wrapTo(text, width);
}

export const fitLines = (lines, width = BASE_WIDTH) => (lines || []).flatMap((l) => fitLine(l, normalizeWidth(width)));

// Regla para la prueba de impresión: debe caber en UN renglón.
export const rulerLine = (width) => "1234567890".repeat(Math.ceil(width / 10)).slice(0, width);

// Alto del renglón en puntos (8 puntos = 1 mm). null = automático: el de fábrica de la impresora en 32 letras y
// 42 puntos en 24 letras, que con el de fábrica salen pegadas.
export const SPACING_MIN = 22;
export const SPACING_MAX = 70;
export const SPACING_STEP = 4;
export const normalizeSpacing = (v) => {
  const n = Number(v);
  return v === null || v === undefined || !Number.isFinite(n) || n <= 0 ? null : Math.min(SPACING_MAX, Math.max(SPACING_MIN, Math.round(n)));
};
// Lo que se manda a la impresora (null = no se manda nada).
export const lineSpacingFor = (spacing, cols) => normalizeSpacing(spacing) ?? (normalizeWidth(cols) === 24 ? 42 : null);
// Un paso más (dir = 1) o menos (dir = -1) de espacio; desde automático parte de lo que hoy sale impreso.
export const stepSpacing = (spacing, cols, dir) => normalizeSpacing((lineSpacingFor(spacing, cols) ?? 30) + dir * SPACING_STEP);
