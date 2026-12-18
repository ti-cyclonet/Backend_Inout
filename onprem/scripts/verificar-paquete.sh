#!/bin/sh
# Comprueba que un paquete descargado sea de CycloNet ANTES de descomprimirlo.
#   sh scripts/verificar-paquete.sh /media/usb/inout-onprem-1.2.0.tar.gz
# Usa el archivo .firma que se descarga junto al paquete (inout-onprem-1.2.0.tar.gz.firma).
# instalar.sh y actualizar.sh --archivo verifican además las imágenes por dentro.
archivo="${1:-}"
[ -f "$archivo" ] || { echo "Uso: sh scripts/verificar-paquete.sh /ruta/inout-onprem-<versión>.tar.gz"; exit 1; }
firma="${2:-$archivo.firma}"
# Rutas absolutas: comun.sh se cambia a la carpeta de la instalación
archivo="$(CDPATH= cd -- "$(dirname -- "$archivo")" && pwd)/$(basename -- "$archivo")"
[ -f "$firma" ] && firma="$(CDPATH= cd -- "$(dirname -- "$firma")" && pwd)/$(basename -- "$firma")"
. "$(dirname -- "$0")/comun.sh"

[ -f "$firma" ] || { echo "Falta $firma (se descarga junto al paquete)."; exit 1; }
verificar_firma "$archivo" "$firma" paquete
echo "Puedes descomprimirlo: tar -xzf $(basename -- "$archivo")"
