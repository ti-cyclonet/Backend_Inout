#!/bin/sh
# Crea la empresa de esta instalación y su usuario administrador de InOut.
#   sh scripts/crear-empresa.sh
# Revisa cada dato al escribirlo y muestra un resumen para corregir: no se crea nada
# hasta confirmarlo. Si un registro anterior quedó a medias, lo completa.
# También acepta las respuestas por variables de entorno (instalación desatendida):
#   EMPRESA_EMAIL, EMPRESA_PASSWORD, EMPRESA_NOMBRE, EMPRESA_TIPO_PERSONA (J|N),
#   EMPRESA_TIPO_DOC, EMPRESA_DOCUMENTO, EMPRESA_TELEFONO, EMPRESA_APELLIDO,
#   EMPRESA_SECTOR (general, restaurant, fashion, hardware, retail, beauty, electronics,
#   automotive, health, sports, home, services, manufacturing)
. "$(dirname -- "$0")/comun.sh"

# Contraseña temporal del registro de Authoriza: no se puede usar como definitiva
CLAVE_TEMPORAL=1234567890
INTERACTIVO=0
trap 'stty echo 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM

mayus() { printf '%s' "$1" | tr '[:lower:]' '[:upper:]'; }
minus() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
cumple() { printf '%s\n' "$1" | grep -qE "$2"; }

# validar_<dato>: recibe lo escrito, deja el valor limpio en VALOR o el problema en PROBLEMA
validar_persona() {
  case "$(mayus "$1")" in
    J|JURIDICA) VALOR=J ;;
    N|NATURAL) VALOR=N ;;
    *) PROBLEMA="Escribe J (jurídica) o N (natural)."; return 1 ;;
  esac
}
validar_nombre() {
  VALOR=$1
  [ "${#1}" -ge 2 ] && [ "${#1}" -le 100 ] || { PROBLEMA="Es obligatorio: entre 2 y 100 caracteres."; return 1; }
}
validar_tipo_doc() {
  VALOR=$(mayus "$1")
  case "$VALOR" in
    CC|CE|NIT|PP|TI) ;;
    *) PROBLEMA="Usa uno de estos: CC, CE, NIT, PP (pasaporte) o TI."; return 1 ;;
  esac
}
validar_documento() {
  VALOR=$1
  cumple "$1" '^[A-Za-z0-9][A-Za-z0-9.-]{3,19}$' || { PROBLEMA="Es obligatorio: entre 4 y 20 números o letras, sin espacios."; return 1; }
}
validar_telefono() {
  VALOR=$1
  cumple "$1" '^[+]?[0-9][0-9 -]{6,18}$' || { PROBLEMA="Es obligatorio: al menos 7 números."; return 1; }
}
validar_sector() {
  case "$(minus "$1")" in
    1|general) VALOR=general ;; 2|restaurant|restaurante) VALOR=restaurant ;;
    3|fashion|moda) VALOR=fashion ;; 4|hardware|ferreteria|ferretería) VALOR=hardware ;;
    5|retail|tienda) VALOR=retail ;; 6|beauty|belleza) VALOR=beauty ;;
    7|electronics|electronica|electrónica) VALOR=electronics ;; 8|automotive|automotriz) VALOR=automotive ;;
    9|health|salud) VALOR=health ;; 10|sports|deportes) VALOR=sports ;;
    11|home|hogar) VALOR=home ;; 12|services|servicios) VALOR=services ;;
    13|manufacturing|manufactura) VALOR=manufacturing ;;
    *) PROBLEMA="Escribe un número del 1 al 13 o el nombre de la lista."; return 1 ;;
  esac
}
validar_email() {
  VALOR=$(minus "$1")
  cumple "$VALOR" '^[a-z0-9_%+-]+([.][a-z0-9_%+-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?[.])+[a-z]{2,}$' \
    || { PROBLEMA="No es un correo válido (ejemplo: nombre@empresa.com)."; return 1; }
}
validar_clave() {
  VALOR=$1
  [ "${#1}" -ge 8 ] || { PROBLEMA="La contraseña debe tener al menos 8 caracteres."; return 1; }
  [ "$1" != "$CLAVE_TEMPORAL" ] || { PROBLEMA="$CLAVE_TEMPORAL es la contraseña temporal del sistema: elige otra."; return 1; }
}

leer_linea() {
  # Deja en LINEA lo que se escribe (sin espacios a los lados)
  INTERACTIVO=1
  read -r LINEA || { [ -n "$LINEA" ] || { echo; echo "Faltan datos: no se creó nada."; exit 1; }; }
}

pedir() {
  # pedir VAR validador "Texto" [defecto]: repite la pregunta hasta que el dato sirva
  while :; do
    if [ -n "${4:-}" ]; then printf '%s [%s]: ' "$3" "$4"; else printf '%s: ' "$3"; fi
    leer_linea
    if "$2" "${LINEA:-${4:-}}"; then eval "$1=\$VALOR"; return 0; fi
    echo "  -> $PROBLEMA"
  done
}

pedir_clave() {
  while :; do
    stty -echo 2>/dev/null || true
    printf 'Contraseña del administrador (mínimo 8 caracteres; no se ve al escribirla): '; leer_linea; echo
    clave=$LINEA
    if ! validar_clave "$clave"; then echo "  -> $PROBLEMA"; continue; fi
    printf 'Repite la contraseña: '; leer_linea; echo
    [ "$clave" = "$LINEA" ] && break
    echo "  -> Las contraseñas no coinciden. Escríbelas de nuevo."
  done
  stty echo 2>/dev/null || true
  EMPRESA_PASSWORD=$clave
}

p_persona() { pedir EMPRESA_TIPO_PERSONA validar_persona "Tipo de persona (J = jurídica, N = natural)" J; }
p_nombre() {
  if [ "$EMPRESA_TIPO_PERSONA" = J ]; then EMPRESA_APELLIDO=''; pedir EMPRESA_NOMBRE validar_nombre "Razón social"
  else pedir EMPRESA_NOMBRE validar_nombre "Nombre"; fi
}
p_apellido() { [ "$EMPRESA_TIPO_PERSONA" = J ] || pedir EMPRESA_APELLIDO validar_nombre "Apellido"; }
p_tipo_doc() {
  if [ "$EMPRESA_TIPO_PERSONA" = J ]; then defecto=NIT; else defecto=CC; fi
  pedir EMPRESA_TIPO_DOC validar_tipo_doc "Tipo de documento (CC, CE, NIT, PP, TI)" "$defecto"
}
p_documento() { pedir EMPRESA_DOCUMENTO validar_documento "Número de documento"; }
p_telefono() { pedir EMPRESA_TELEFONO validar_telefono "Teléfono"; }
p_sector() {
  # Define qué módulos se ofrecen (p. ej. mesas y cocina solo en restaurantes).
  # Si la licencia trae un sector, manda el de la licencia.
  echo "Tipo de negocio:"
  echo "   1) General            6) Belleza           11) Hogar"
  echo "   2) Restaurante        7) Electrónica       12) Servicios"
  echo "   3) Moda               8) Automotriz        13) Manufactura"
  echo "   4) Ferretería         9) Salud"
  echo "   5) Tienda / retail   10) Deportes"
  pedir EMPRESA_SECTOR validar_sector "Número o nombre del tipo de negocio" 1
}
p_email() { pedir EMPRESA_EMAIL validar_email "Correo del administrador (con él inicia sesión)"; }

dato() {
  # dato VAR validador pregunta: si la variable ya viene definida la valida; si no, pregunta
  if eval "[ -n \"\${$1+x}\" ]"; then
    eval "actual=\$$1"
    "$2" "$actual" || { echo "$1: $PROBLEMA No se creó nada."; exit 1; }
    eval "$1=\$VALOR"
  else
    "$3"
  fi
}

registrar() {
  # registrar revisar|crear. En "revisar" no escribe nada: solo mira correo y documento.
  node_authoriza "$ONPREM_DIR/scripts/crear-empresa.js" -e EMPRESA_ACCION="$1" \
    -e EMPRESA_EMAIL="$EMPRESA_EMAIL" -e EMPRESA_PASSWORD="$EMPRESA_PASSWORD" \
    -e EMPRESA_NOMBRE="$EMPRESA_NOMBRE" -e EMPRESA_APELLIDO="${EMPRESA_APELLIDO:-}" \
    -e EMPRESA_TIPO_PERSONA="$EMPRESA_TIPO_PERSONA" -e EMPRESA_TIPO_DOC="$EMPRESA_TIPO_DOC" \
    -e EMPRESA_DOCUMENTO="$EMPRESA_DOCUMENTO" -e EMPRESA_TELEFONO="${EMPRESA_TELEFONO:-}" \
    -e EMPRESA_SECTOR="$EMPRESA_SECTOR"
}

esperar_authoriza

dato EMPRESA_TIPO_PERSONA validar_persona p_persona
dato EMPRESA_NOMBRE validar_nombre p_nombre
[ "$EMPRESA_TIPO_PERSONA" = J ] || dato EMPRESA_APELLIDO validar_nombre p_apellido
dato EMPRESA_TIPO_DOC validar_tipo_doc p_tipo_doc
dato EMPRESA_DOCUMENTO validar_documento p_documento
# En una instalación desatendida el teléfono puede ir vacío
[ -n "${EMPRESA_TELEFONO+x}" ] && [ -z "$EMPRESA_TELEFONO" ] || dato EMPRESA_TELEFONO validar_telefono p_telefono
dato EMPRESA_SECTOR validar_sector p_sector
dato EMPRESA_EMAIL validar_email p_email
dato EMPRESA_PASSWORD validar_clave pedir_clave

while :; do
  listo=1
  registrar revisar || listo=0
  if [ "$INTERACTIVO" = 0 ]; then
    [ "$listo" = 1 ] || { echo "No se creó nada."; exit 1; }
    break
  fi
  echo
  echo "Revisa los datos (todavía no se ha creado nada):"
  if [ "$EMPRESA_TIPO_PERSONA" = J ]; then
    echo "  1) Tipo de persona:   Jurídica"
    echo "  2) Razón social:      $EMPRESA_NOMBRE"
  else
    echo "  1) Tipo de persona:   Natural"
    echo "  2) Nombre:            $EMPRESA_NOMBRE $EMPRESA_APELLIDO"
  fi
  echo "  3) Documento:         $EMPRESA_TIPO_DOC $EMPRESA_DOCUMENTO"
  echo "  4) Teléfono:          $EMPRESA_TELEFONO"
  echo "  5) Tipo de negocio:   $EMPRESA_SECTOR"
  echo "  6) Correo:            $EMPRESA_EMAIL"
  echo "  7) Contraseña:        ********"
  if [ "$listo" = 1 ]; then printf 'S = crear la empresa, 1 a 7 = corregir ese dato, X = salir: '
  else printf 'Hay un dato por corregir. 1 a 7 = corregir ese dato, X = salir: '; fi
  leer_linea
  case "$(mayus "$LINEA")" in
    S|SI|SÍ) [ "$listo" = 0 ] || break ;;
    1) p_persona; p_nombre; p_apellido; p_tipo_doc; p_documento ;;
    2) p_nombre; p_apellido ;;
    3) p_tipo_doc; p_documento ;;
    4) p_telefono ;;
    5) p_sector ;;
    6) p_email ;;
    7) pedir_clave ;;
    X) echo "No se creó nada."; exit 1 ;;
    *) echo "  -> Opción no reconocida." ;;
  esac
done

registrar crear

url=$(leer_env PUBLIC_URL)
echo "Inicia sesión en ${url:-http://localhost}/login con $EMPRESA_EMAIL"
