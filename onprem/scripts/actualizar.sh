#!/bin/sh
# Actualiza InOut on-premise a otra versión.
#   sh scripts/actualizar.sh              # reconstruye las ramas/tags de .env (trae lo último)
#   sh scripts/actualizar.sh v2027.01     # fija INOUT_REF, FRONTEND_REF y AUTHORIZA_REF a ese tag
#   sh scripts/actualizar.sh --archivo /media/usb/inout-onprem-v2027.01/onprem/imagenes.tar
#                                          # sin internet: imágenes de un paquete de empaquetar.sh
#                                          # (verifica imagenes.firma antes de cargar nada)
# Antes de actualizar saca un respaldo de las bases y de las imágenes subidas.
. "$(dirname -- "$0")/comun.sh"

archivo=""
if [ "${1:-}" = "--archivo" ]; then
  archivo="${2:-}"
  [ -f "$archivo" ] || { echo "No existe el archivo de imágenes: $archivo"; exit 1; }
  # La versión del paquete viene en el nombre de sus imágenes (cyclonet/inout-api:<versión>)
  version=$(tar -xOf "$archivo" manifest.json | tr ',' '\n' | sed -n 's/.*cyclonet\/inout-api:\([^"]*\)".*/\1/p' | head -n 1)
  [ -n "$version" ] || { echo "El archivo no trae la imagen cyclonet/inout-api."; exit 1; }
  # Antes de tocar nada: que las imágenes sean de CycloNet y de esa versión
  verificar_imagenes "$archivo" "$version"
  set -- "$version"
fi

if [ -n "${1:-}" ]; then
  poner_env INOUT_REF "$1"
  poner_env FRONTEND_REF "$1"
  poner_env AUTHORIZA_REF "$1"
  if [ -z "$archivo" ]; then
    # Los commits fijados por un paquete anterior ya no aplican: se construye la versión pedida
    for v in INOUT_CONTEXT FRONTEND_CONTEXT AUTHORIZA_CONTEXT; do
      case "$(leer_env "$v")" in https://github.com/*) poner_env "$v" "" ;; esac
    done
  fi
  echo "Versión fijada en .env: $1"
fi

sh "$ONPREM_DIR/scripts/respaldar.sh"

# Las tablas nuevas o columnas nuevas las crea cada backend al arrancar (synchronize).
if [ -n "$archivo" ]; then
  echo "Cargando imágenes desde $archivo..."
  docker load -i "$archivo"
  dc up -d --no-build
else
  echo "Construyendo la nueva versión..."
  dc build --pull --no-cache
  dc up -d
fi
esperar_authoriza
esperar_inout
dc image prune -f >/dev/null 2>&1 || true
echo "Actualización terminada."
