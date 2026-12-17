#!/bin/sh
# Restaura un respaldo hecho con respaldar.sh (REEMPLAZA los datos actuales).
#   sh scripts/restaurar.sh respaldos/AAAAMMDD-HHMMSS
. "$(dirname -- "$0")/comun.sh"

origen="${1:-}"
[ -n "$origen" ] && [ -d "$origen" ] || { echo "Uso: sh scripts/restaurar.sh respaldos/AAAAMMDD-HHMMSS"; exit 1; }

printf 'Esto reemplaza las bases y las imágenes actuales por las de %s. Escribe SI para continuar: ' "$origen"
read -r ok
[ "$ok" = "SI" ] || { echo "Cancelado."; exit 1; }

dc stop web inout-api authoriza-api
for dump in "$origen"/*.dump; do
  base=$(basename "$dump" .dump)
  echo "Restaurando base $base"
  dc exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --if-exists "$0" && createdb -U "$POSTGRES_USER" "$0"' "$base"
  dc exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$0" --no-owner' "$base" < "$dump"
done

if [ -f "$origen/archivos.tar.gz" ]; then
  echo "Restaurando imágenes"
  dc run --rm --no-deps -T --entrypoint sh inout-api -c 'rm -rf /app/storage/* && tar -C /app/storage -xzf -' < "$origen/archivos.tar.gz"
fi

if [ -f "$origen/licencia.tar.gz" ]; then
  echo "Restaurando licencia"
  dc run --rm --no-deps -T --entrypoint sh inout-api -c 'rm -rf /app/licencia/* /app/licencia/.[!.]* 2>/dev/null; tar -C /app/licencia -xzf -' < "$origen/licencia.tar.gz"
fi

dc up -d
esperar_authoriza
esperar_inout
echo "Restauración terminada."
