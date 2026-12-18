#!/bin/sh
# Licencia de InOut en sitio.
#   sh scripts/licencia.sh                       # muestra el estado y el código de la instalación
#   sh scripts/licencia.sh /media/usb/inout-*.lic  # instala el archivo que entrega CycloNet
# (También se puede instalar desde la app: Licencia › Instalar archivo de licencia.)
. "$(dirname -- "$0")/comun.sh"

if [ -n "${1:-}" ]; then
  [ -f "$1" ] || { echo "No existe el archivo: $1"; exit 1; }
  dc exec -T inout-api node -e '
    const { onpremLicense } = require("./dist/onprem-license/onprem-license");
    let text = ""; process.stdin.on("data", (d) => (text += d)).on("end", () => {
      try {
        const s = onpremLicense.install(text);
        console.log("Licencia instalada: " + s.license.customerName + " · " + s.license.packageName + " · vence " + s.license.validUntil.slice(0, 10) + " (" + s.daysLeft + " días)");
      } catch (e) { console.error("ERROR: " + e.message); process.exit(1); }
    });' < "$1"
else
  dc exec -T inout-api node -e '
    const { onpremLicense } = require("./dist/onprem-license/onprem-license");
    const s = onpremLicense.state();
    console.log("Código de esta instalación: " + s.installationCode);
    const tipo = s.license && s.license.trial ? " (PRUEBA)" : "";
    if (s.valid) console.log("Vigente" + tipo + ": " + s.license.customerName + " · " + s.license.packageName + " · vence " + s.license.validUntil.slice(0, 10) + " (" + s.daysLeft + " días)");
    else { console.log(s.code + ": " + s.message); process.exit(2); }'
fi
