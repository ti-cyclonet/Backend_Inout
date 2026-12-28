#!/bin/sh
# Funciones comunes de los scripts de InOut on-premise.
set -eu
# Git Bash (Windows): no convertir rutas como /app/storage en rutas de Windows
export MSYS_NO_PATHCONV=1

ONPREM_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ONPREM_DIR"

dc() { docker compose "$@"; }

leer_env() {
  # Valor de una variable de .env (sin evaluar el archivo como shell)
  [ -f .env ] || return 0
  grep -E "^$1=" .env | tail -n 1 | cut -d= -f2-
}

poner_env() {
  # Fija VAR=valor en .env (reemplaza la línea o la agrega)
  if grep -qE "^$1=" .env; then
    tmp=$(mktemp)
    awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' .env > "$tmp"
    cat "$tmp" > .env && rm -f "$tmp"
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
}

aleatorio() {
  # Cadena aleatoria de $1 caracteres [A-Za-z0-9]
  LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c "${1:-48}"
}

psql_db() {
  # Consulta en una base ($1) y devuelve el resultado sin formato
  base="$1"; shift
  dc exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$0" -At' "$base" "$@"
}

asegurar_bases() {
  # Arranca PostgreSQL y deja listas la clave y las bases de .env. El contenedor solo
  # las crea con el volumen vacío: si quedaron datos de una instalación anterior (o la
  # primera creación se interrumpió), .env y la base no coinciden y nada arranca.
  # No borra datos.
  dc up -d --no-build db
  printf 'Esperando a PostgreSQL'
  i=0
  until dc exec -T db sh -c 'pg_isready -q -h 127.0.0.1 -U "$POSTGRES_USER"' >/dev/null 2>&1; do
    i=$((i+1))
    if [ "$i" -gt 90 ]; then echo; echo "PostgreSQL no respondió en 3 minutos. Revisa: docker compose logs db"; exit 1; fi
    printf '.'; sleep 2
  done
  echo ' listo.'
  if ! dc exec -T db sh -c 'psql -U "$POSTGRES_USER" -d postgres -c "SELECT 1"' >/dev/null 2>&1; then
    echo "En este servidor hay datos de una instalación anterior con otro usuario de base de datos."
    echo "Pon en DB_USER (.env) el usuario de esa instalación y repite el comando."
    exit 1
  fi
  # Por el nombre del contenedor sí se exige la clave (así se conectan los backends)
  if ! dc exec -T db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -h "$(hostname)" -U "$POSTGRES_USER" -d postgres -c "SELECT 1"' >/dev/null 2>&1; then
    echo "Hay datos de una instalación anterior con otra clave: se conservan y se les pone la clave de .env."
    dc exec -T db sh -c 'psql -q -v ON_ERROR_STOP=1 -v u="$POSTGRES_USER" -v p="$POSTGRES_PASSWORD" -U "$POSTGRES_USER" -d postgres' <<'SQL'
ALTER ROLE :"u" PASSWORD :'p';
SQL
  fi
  a=$(leer_env AUTHORIZA_DB_NAME); b=$(leer_env INOUT_DB_NAME)
  for base in "${a:-AuthorizaDB}" "${b:-InoutDB}"; do
    dc exec -T db sh -c 'psql -U "$POSTGRES_USER" -d postgres -At -c "SELECT datname FROM pg_database"' | tr -d '\r' | grep -qxF "$base" && continue
    echo "Faltaba la base de datos $base: se crea."
    dc exec -T db sh -c 'createdb -U "$POSTGRES_USER" "$0"' "$base"
  done
}

esperar_authoriza() {
  printf 'Esperando a Authoriza'
  i=0
  until dc exec -T authoriza-api node -e "fetch('http://localhost:3000/api/auth/check-email',{method:'POST',headers:{'Content-Type':'application/json'},body:'{\"email\":\"x@x.co\"}'}).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))" </dev/null >/dev/null 2>&1; do
    i=$((i+1))
    if [ "$i" -gt 120 ]; then echo; echo "Authoriza no respondió en 10 minutos. Revisa: docker compose logs authoriza-api"; exit 1; fi
    printf '.'; sleep 5
  done
  echo ' listo.'
}

esperar_inout() {
  printf 'Esperando a InOut API'
  i=0
  until dc exec -T inout-api node -e "fetch('http://localhost:3001/api/').then(()=>process.exit(0)).catch(()=>process.exit(1))" </dev/null >/dev/null 2>&1; do
    i=$((i+1))
    if [ "$i" -gt 120 ]; then echo; echo "InOut API no respondió en 10 minutos. Revisa: docker compose logs inout-api"; exit 1; fi
    printf '.'; sleep 5
  done
  echo ' listo.'
}

# Ejecuta un script de Node (archivo $1) dentro del contenedor de Authoriza,
# que ya tiene la conexión a su base y las dependencias (pg). Las variables
# extra se pasan como -e NOMBRE=valor en $2...
node_authoriza() {
  script="$1"; shift
  dc exec -T "$@" authoriza-api node - < "$script"
}

# --- Firma de los paquetes sin internet ------------------------------------
# imagenes.tar va acompañado de imagenes.firma (version, sha256, firma). La firma
# Ed25519 es de CycloNet (la misma llave de las licencias) sobre el texto
# "inout-onprem:<versión>:imagenes:<sha256>"; aquí solo está la llave pública.
LLAVE_PUBLICA_CYCLONET='-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAbOH89Drcmh4bjq5FYh5niVUfbtW973lMtWbTsiNaqag=
-----END PUBLIC KEY-----'

sha256_de() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else openssl dgst -sha256 -r "$1" | cut -d' ' -f1; fi
}

firmar_imagenes() {
  # $1 imagenes.tar, $2 versión, $3 llave privada PEM -> escribe imagenes.firma al lado
  sha=$(sha256_de "$1")
  tmp=$(mktemp -d)
  printf 'inout-onprem:%s:imagenes:%s' "$2" "$sha" > "$tmp/mensaje"
  openssl pkeyutl -sign -inkey "$3" -rawin -in "$tmp/mensaje" -out "$tmp/firma"
  {
    echo "version=$2"
    echo "sha256=$sha"
    echo "firma=$(base64 < "$tmp/firma" | tr -d '\n')"
  } > "$(dirname -- "$1")/imagenes.firma"
  rm -rf "$tmp"
  echo "Imágenes firmadas (sha256 $sha)."
}

verificar_firma() {
  # $1 archivo, $2 su .firma, $3 tipo (imagenes|paquete), $4 (opcional) versión esperada.
  # Sale con error si el archivo no es de CycloNet.
  firma="$2"
  command -v openssl >/dev/null 2>&1 || { echo "Falta openssl (versión 3) para verificar la firma: sudo apt install openssl"; exit 1; }
  f_version=$(sed -n 's/^version=//p' "$firma" | head -n 1)
  f_sha=$(sed -n 's/^sha256=//p' "$firma" | head -n 1)
  f_b64=$(sed -n 's/^firma=//p' "$firma" | head -n 1)
  if [ -n "${4:-}" ] && [ "$f_version" != "$4" ]; then
    echo "La firma es de la versión $f_version pero el archivo es de la $4."; exit 1
  fi
  printf 'Verificando la firma de %s (versión %s)...' "$(basename -- "$1")" "$f_version"
  real=$(sha256_de "$1")
  if [ "$real" != "$f_sha" ]; then
    echo; echo "$(basename -- "$1") está dañado o fue modificado (sha256 distinto). Vuelve a descargarlo."; exit 1
  fi
  tmp=$(mktemp -d)
  printf '%s\n' "$LLAVE_PUBLICA_CYCLONET" > "$tmp/llave.pem"
  printf 'inout-onprem:%s:%s:%s' "$f_version" "$3" "$f_sha" > "$tmp/mensaje"
  printf '%s' "$f_b64" | base64 -d > "$tmp/firma" 2>/dev/null || true
  if openssl pkeyutl -verify -pubin -inkey "$tmp/llave.pem" -rawin -in "$tmp/mensaje" -sigfile "$tmp/firma" >/dev/null 2>&1; then
    rm -rf "$tmp"; echo ' correcta.'
  else
    rm -rf "$tmp"
    echo; echo "La firma NO es válida: el archivo no es de CycloNet o fue alterado. No se instala."
    echo "(Si el servidor tiene openssl 1.x, actualízalo a la versión 3: Ubuntu 22.04+ / Debian 12.)"
    exit 1
  fi
}

verificar_imagenes() {
  # $1 imagenes.tar; $2 (opcional) versión esperada. Usa imagenes.firma del mismo paquete.
  firma="$(dirname -- "$1")/imagenes.firma"
  if [ ! -f "$firma" ]; then
    if [ "${INOUT_PERMITIR_SIN_FIRMA:-}" = 1 ]; then
      echo "AVISO: $1 no trae imagenes.firma; se instala sin verificar (INOUT_PERMITIR_SIN_FIRMA=1)."
      return 0
    fi
    echo "Falta $firma: no se puede comprobar que el paquete sea de CycloNet."
    echo "Usa el paquete completo tal como se descargó (trae imagenes.tar e imagenes.firma)."
    exit 1
  fi
  verificar_firma "$1" "$firma" imagenes "${2:-}"
}
