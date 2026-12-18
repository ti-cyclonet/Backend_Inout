#!/bin/sh
# Crea la empresa de esta instalación y su usuario administrador de InOut.
#   sh scripts/crear-empresa.sh
# También acepta las respuestas por variables de entorno (instalación desatendida):
#   EMPRESA_EMAIL, EMPRESA_PASSWORD, EMPRESA_NOMBRE, EMPRESA_TIPO_PERSONA (J|N),
#   EMPRESA_TIPO_DOC, EMPRESA_DOCUMENTO, EMPRESA_TELEFONO, EMPRESA_APELLIDO,
#   EMPRESA_SECTOR (general, restaurant, fashion, hardware, retail, beauty, electronics,
#   automotive, health, sports, home, services, manufacturing)
. "$(dirname -- "$0")/comun.sh"

preguntar() {
  # preguntar VAR "Texto" [defecto]
  # Definida (aunque vacía) = ya respondida, p. ej. en una instalación desatendida
  if eval "[ -n \"\${$1+x}\" ]"; then
    eval "actual=\${$1}"
  else
    if [ -n "${3:-}" ]; then printf '%s [%s]: ' "$2" "$3"; else printf '%s: ' "$2"; fi
    read -r actual || true
    [ -n "$actual" ] || actual="${3:-}"
  fi
  eval "$1=\$actual"
}

preguntar EMPRESA_TIPO_PERSONA "Tipo de persona (J = jurídica, N = natural)" "J"
if [ "$EMPRESA_TIPO_PERSONA" = "J" ]; then
  preguntar EMPRESA_NOMBRE "Razón social"
  preguntar EMPRESA_TIPO_DOC "Tipo de documento" "NIT"
else
  preguntar EMPRESA_NOMBRE "Nombre"
  preguntar EMPRESA_APELLIDO "Apellido"
  preguntar EMPRESA_TIPO_DOC "Tipo de documento" "CC"
fi
preguntar EMPRESA_DOCUMENTO "Número de documento"
preguntar EMPRESA_TELEFONO "Teléfono" ""

# Tipo de negocio: define qué módulos se ofrecen (p. ej. mesas y cocina solo en
# restaurantes). Si la licencia trae un sector, manda el de la licencia.
if [ -z "${EMPRESA_SECTOR+x}" ]; then
  echo "Tipo de negocio:"
  echo "   1) General            6) Belleza           11) Hogar"
  echo "   2) Restaurante        7) Electrónica       12) Servicios"
  echo "   3) Moda               8) Automotriz        13) Manufactura"
  echo "   4) Ferretería         9) Salud"
  echo "   5) Tienda / retail   10) Deportes"
fi
preguntar EMPRESA_SECTOR "Número o nombre del tipo de negocio" "1"
case "$EMPRESA_SECTOR" in
  1|general) EMPRESA_SECTOR=general ;; 2|restaurant|restaurante) EMPRESA_SECTOR=restaurant ;;
  3|fashion|moda) EMPRESA_SECTOR=fashion ;; 4|hardware|ferreteria|ferretería) EMPRESA_SECTOR=hardware ;;
  5|retail|tienda) EMPRESA_SECTOR=retail ;; 6|beauty|belleza) EMPRESA_SECTOR=beauty ;;
  7|electronics|electronica|electrónica) EMPRESA_SECTOR=electronics ;; 8|automotive|automotriz) EMPRESA_SECTOR=automotive ;;
  9|health|salud) EMPRESA_SECTOR=health ;; 10|sports|deportes) EMPRESA_SECTOR=sports ;;
  11|home|hogar) EMPRESA_SECTOR=home ;; 12|services|servicios) EMPRESA_SECTOR=services ;;
  13|manufacturing|manufactura) EMPRESA_SECTOR=manufacturing ;;
  *) echo "Tipo de negocio no reconocido: $EMPRESA_SECTOR"; exit 1 ;;
esac
preguntar EMPRESA_EMAIL "Correo del administrador (con él inicia sesión)"
if [ -z "${EMPRESA_PASSWORD:-}" ]; then
  stty -echo 2>/dev/null || true
  printf 'Contraseña del administrador (mínimo 8 caracteres): '; read -r EMPRESA_PASSWORD; echo
  printf 'Repite la contraseña: '; read -r repetida; echo
  stty echo 2>/dev/null || true
  [ "$EMPRESA_PASSWORD" = "$repetida" ] || { echo "Las contraseñas no coinciden."; exit 1; }
fi
[ "${#EMPRESA_PASSWORD}" -ge 8 ] || { echo "La contraseña debe tener al menos 8 caracteres."; exit 1; }

esperar_authoriza
node_authoriza "$ONPREM_DIR/scripts/crear-empresa.js" \
  -e EMPRESA_EMAIL="$EMPRESA_EMAIL" -e EMPRESA_PASSWORD="$EMPRESA_PASSWORD" \
  -e EMPRESA_NOMBRE="$EMPRESA_NOMBRE" -e EMPRESA_APELLIDO="${EMPRESA_APELLIDO:-}" \
  -e EMPRESA_TIPO_PERSONA="$EMPRESA_TIPO_PERSONA" -e EMPRESA_TIPO_DOC="$EMPRESA_TIPO_DOC" \
  -e EMPRESA_DOCUMENTO="$EMPRESA_DOCUMENTO" -e EMPRESA_TELEFONO="${EMPRESA_TELEFONO:-}" \
  -e EMPRESA_SECTOR="$EMPRESA_SECTOR"

url=$(leer_env PUBLIC_URL)
echo "Inicia sesión en ${url:-http://localhost}/login con $EMPRESA_EMAIL"
