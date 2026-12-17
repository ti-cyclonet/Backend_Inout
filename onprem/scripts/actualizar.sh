#!/bin/sh
# Actualiza InOut on-premise a otra versión.
#   sh scripts/actualizar.sh              # reconstruye las ramas/tags de .env (trae lo último)
#   sh scripts/actualizar.sh v2027.01     # fija INOUT_REF, FRONTEND_REF y AUTHORIZA_REF a ese tag
# Antes de actualizar saca un respaldo de las bases y de las imágenes subidas.
. "$(dirname -- "$0")/comun.sh"

if [ -n "${1:-}" ]; then
  poner_env INOUT_REF "$1"
  poner_env FRONTEND_REF "$1"
  poner_env AUTHORIZA_REF "$1"
  echo "Versión fijada en .env: $1"
fi

sh "$ONPREM_DIR/scripts/respaldar.sh"

echo "Construyendo la nueva versión..."
dc build --pull --no-cache
# Las tablas nuevas o columnas nuevas las crea cada backend al arrancar (synchronize).
dc up -d
esperar_authoriza
esperar_inout
dc image prune -f >/dev/null 2>&1 || true
echo "Actualización terminada."
