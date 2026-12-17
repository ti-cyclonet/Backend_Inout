#!/bin/sh
# Asigna una contraseña nueva a un usuario de esta instalación.
#   sh scripts/cambiar-clave.sh usuario@empresa.com
. "$(dirname -- "$0")/comun.sh"

email="${1:-}"
[ -n "$email" ] || { echo "Uso: sh scripts/cambiar-clave.sh usuario@empresa.com"; exit 1; }
stty -echo 2>/dev/null || true
printf 'Contraseña nueva (mínimo 8 caracteres): '; read -r clave; echo
printf 'Repite la contraseña: '; read -r repetida; echo
stty echo 2>/dev/null || true
[ "$clave" = "$repetida" ] || { echo "Las contraseñas no coinciden."; exit 1; }
[ "${#clave}" -ge 8 ] || { echo "La contraseña debe tener al menos 8 caracteres."; exit 1; }

node_authoriza "$ONPREM_DIR/scripts/cambiar-clave.js" -e USUARIO_EMAIL="$email" -e USUARIO_PASSWORD="$clave"
