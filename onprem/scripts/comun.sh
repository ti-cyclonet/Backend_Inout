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

esperar_authoriza() {
  printf 'Esperando a Authoriza'
  i=0
  until dc exec -T authoriza-api node -e "fetch('http://localhost:3000/api/auth/check-email',{method:'POST',headers:{'Content-Type':'application/json'},body:'{\"email\":\"x@x.co\"}'}).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; do
    i=$((i+1))
    if [ "$i" -gt 120 ]; then echo; echo "Authoriza no respondió en 10 minutos. Revisa: docker compose logs authoriza-api"; exit 1; fi
    printf '.'; sleep 5
  done
  echo ' listo.'
}

esperar_inout() {
  printf 'Esperando a InOut API'
  i=0
  until dc exec -T inout-api node -e "fetch('http://localhost:3001/api/').then(()=>process.exit(0)).catch(()=>process.exit(1))" >/dev/null 2>&1; do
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
