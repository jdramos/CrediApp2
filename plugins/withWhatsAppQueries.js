// Android 11+: para saber si WhatsApp / WhatsApp Business están instalados (y abrir
// directo el chat del cliente al compartir un comprobante) el manifiesto debe
// declararlos en <queries>. La carpeta android/ no se versiona; este plugin lo
// vuelve a poner si se regenera con `expo prebuild`.
const { withAndroidManifest } = require("@expo/config-plugins");

const PACKAGES = ["com.whatsapp", "com.whatsapp.w4b"];

module.exports = (config) =>
  withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.queries = manifest.queries || [{}];
    const q = manifest.queries[0];
    q.package = q.package || [];
    for (const name of PACKAGES) {
      if (!q.package.some((p) => p.$?.["android:name"] === name)) q.package.push({ $: { "android:name": name } });
    }
    return cfg;
  });
