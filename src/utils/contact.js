import { Alert, Linking, Platform } from "react-native";
import { captureRef } from "react-native-view-shot";
import { money } from "./format";
import { shareImage } from "./shareImage";
// Código del país de la empresa para los números locales (Nicaragua 505,
// Honduras 504): WhatsApp necesita el número internacional sin "+".
import { currentCountry } from "./countryProfile";
import { localSymbol } from "./countryProfile";


// Cada aviso manual (SMS o WhatsApp) que el cobrador manda desde la app se reporta
// a la oficina para detectar fraude (SessionContext registra el reporte con el
// token de la sesión). `meta`: { kind: "PAYMENT" | "REMINDER", paymentId, loanId }.
let noticeReporter = null;
export const setNoticeReporter = (fn) => {
  noticeReporter = fn;
};
const reportManualNotice = (channel, phone, body, meta = {}) => {
  try {
    noticeReporter?.({
      kind: meta.kind || "REMINDER",
      channel,
      status: "OPENED",
      payment_id: meta.paymentId,
      loan_id: meta.loanId,
      phone_to: String(phone || "").replace(/[^\d+]/g, "") || undefined,
      message: body,
    });
  } catch {
    // reportar no debe estorbar el envío
  }
};

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

// "2026-10-30" (o con hora) -> "30 de octubre".
export function longDate(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  return `${Number(m[3])} de ${MONTHS[Number(m[2]) - 1]}`;
}

// Celular primero y, si no hay, el teléfono fijo.
export const phoneOf = (c) => c?.cellphone || c?.telephone || "";

const firstName = (full) => String(full || "").trim().split(/\s+/)[0] || "";

// Texto del SMS/WhatsApp con el pago que acaba de recibir el cliente.
// `principalAfter` es el saldo que se le dice al cliente tras el pago y
// `balanceLabel` cómo se llama: "Saldo capital" (sobre saldo) o "Saldo total" (flat:
// capital + el interés que falta según el plan).
export function buildPaymentMessage({ tenantName, amount, date, loanLabel, principal, interest, principalAfter, balanceLabel = "Saldo capital", receiptNumber, usd }) {
  const parts = [
    `${tenantName || "CrediMaster"}: recibimos su pago de ${money(amount)} el ${date} al crédito #${loanLabel}${receiptNumber ? ` (recibo ${receiptNumber})` : ""}.`,
  ];
  if (usd) parts.push(`Lo recibimos en dólares: US$ ${Number(usd.foreign_amount).toFixed(2)} al tipo de cambio de compra ${localSymbol()} ${Number(usd.fx_rate).toFixed(2)}.`);
  // Solo el total pagado y el nuevo saldo, sin detalle de capital, interés ni cuotas.
  if (principalAfter != null) parts.push(`Nuevo ${String(balanceLabel).toLowerCase()}: ${money(principalAfter)}.`);
  parts.push("¡Gracias!");
  return parts.join(" ");
}

// Recordatorio de cobro: si tiene cuotas vencidas se las recuerda; si está al
// día, avisa de la próxima cuota.
export function buildReminderMessage({ tenantName, customerName, loanLabel, overdueInstallments, overdueAmount, daysOverdue, nextAmount, nextDate }) {
  const name = firstName(customerName);
  const hello = `${tenantName || "CrediMaster"}: Estimado(a)${name ? ` ${name}` : ""},`;
  const n = Number(overdueInstallments) || 0;
  if (n > 0) {
    const days = Number(daysOverdue) > 0 ? ` (${daysOverdue} días de atraso)` : "";
    return `${hello} su crédito #${loanLabel} tiene ${n} cuota${n === 1 ? "" : "s"} vencida${n === 1 ? "" : "s"} por ${money(overdueAmount)}${days}. Le agradecemos ponerse al día. ¡Gracias!`;
  }
  if (Number(nextAmount) > 0) {
    const when = nextDate ? ` y vence el ${longDate(nextDate)}` : "";
    return `${hello} le recordamos que la próxima cuota de su crédito #${loanLabel} es de ${money(nextAmount)}${when}. ¡Gracias!`;
  }
  return `${hello} le saludamos por su crédito #${loanLabel}. ¡Gracias por su puntualidad!`;
}

function noPhone() {
  Alert.alert("Sin teléfono", "Este cliente no tiene un número de teléfono registrado.");
}

// Abre la app de mensajes con el texto listo (se envía con el plan del
// teléfono del cobrador). En el navegador de escritorio no hay app de SMS.
export async function openSms(phone, body, meta) {
  const to = String(phone || "").replace(/[^\d+]/g, "");
  if (!to) return noPhone();
  try {
    await Linking.openURL(`sms:${to}${Platform.OS === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`);
    reportManualNotice("MANUAL_SMS", to, body, meta);
  } catch {
    Alert.alert("No se pudo abrir los mensajes", "Este dispositivo no puede enviar SMS desde la app.");
  }
}

// Abre WhatsApp en la conversación con el cliente, con el texto ya escrito.
export async function openWhatsApp(phone, body, meta) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return noPhone();
  const { prefix, digits: localLength } = currentCountry().phone;
  if (digits.length === localLength) digits = `${prefix}${digits}`;
  try {
    await Linking.openURL(`https://wa.me/${digits}?text=${encodeURIComponent(body)}`);
    reportManualNotice("MANUAL_WHATSAPP", digits, body, meta);
  } catch {
    Alert.alert("No se pudo abrir WhatsApp", "Verificá que WhatsApp esté instalado en este dispositivo.");
  }
}

// Número en formato internacional sin "+" (el que usa WhatsApp), o "" si no hay.
function whatsAppDigits(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  const { prefix, digits: localLength } = currentCountry().phone;
  if (digits.length === localLength) digits = `${prefix}${digits}`;
  return digits;
}

// Android: abre WhatsApp directo en el chat del número con la imagen ya adjunta (el
// cobrador solo toca «Enviar»). Usa WhatsApp y, si no está, WhatsApp Business.
// Devuelve true si abrió el chat; false si no se pudo (sin WhatsApp, error de la
// librería o del intent) para que quien llama use la hoja de compartir de siempre.
async function shareImageToWhatsAppChat(uri, digits) {
  if (Platform.OS !== "android" || !digits) return false;
  try {
    const Share = require("react-native-share").default;
    for (const [social, pkg] of [
      [Share.Social.WHATSAPP, "com.whatsapp"],
      [Share.Social.WHATSAPPBUSINESS, "com.whatsapp.w4b"],
    ]) {
      const installed = await Share.isPackageInstalled(pkg).then((r) => !!(r?.isInstalled ?? r)).catch(() => false);
      if (!installed) continue;
      await Share.shareSingle({ social, whatsAppNumber: digits, url: uri, type: "image/png", failOnCancel: false });
      return true;
    }
  } catch {
    // cae a la hoja de compartir
  }
  return false;
}

// WhatsApp con la IMAGEN del comprobante (no texto). wa.me no puede adjuntar
// archivos, así que se captura el comprobante: en Android se abre WhatsApp directo en
// el chat del cliente con la imagen lista (shareImageToWhatsAppChat); si no se puede
// (iPhone, sin WhatsApp, falla) se abre la hoja de compartir del sistema y el cobrador
// elige WhatsApp y el chat. Se reporta a la oficina igual que el aviso de texto.
// `shotRef`: ref del ViewShot que envuelve el comprobante. Lanza si no se pudo
// capturar/compartir.
export async function sendReceiptImageWhatsApp(shotRef, phone, meta) {
  const uri = await captureRef(shotRef, { format: "png", quality: 0.95 });
  const digits = whatsAppDigits(phone);
  if (!(await shareImageToWhatsAppChat(uri, digits))) await shareImage(uri, "Comprobante de pago");
  reportManualNotice("MANUAL_WHATSAPP", digits || phone, "[Imagen del comprobante de pago]", meta);
}

export async function callPhone(phone) {
  const to = String(phone || "").replace(/[^\d+]/g, "");
  if (!to) return noPhone();
  try {
    await Linking.openURL(`tel:${to}`);
  } catch {
    Alert.alert("No se pudo llamar", "Este dispositivo no puede hacer llamadas desde la app.");
  }
}
