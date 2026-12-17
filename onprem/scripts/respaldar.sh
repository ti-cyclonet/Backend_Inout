#!/bin/sh
# Respaldo de InOut on-premise: bases de datos (pg_dump) e imágenes subidas.
#   sh scripts/respaldar.sh
# Queda en respaldos/AAAAMMDD-HHMMSS/. Copia esa carpeta fuera del servidor.
. "$(dirname -- "$0")/comun.sh"

destino="respaldos/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$destino"

a=$(leer_env AUTHORIZA_DB_NAME); i=$(leer_env INOUT_DB_NAME)
for base in "${a:-AuthorizaDB}" "${i:-InoutDB}"; do
  echo "Respaldando base $base"
  dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$0" -Fc' "$base" > "$destino/$base.dump"
done

echo "Respaldando imágenes subidas"
dc exec -T inout-api tar -C /app/storage -czf - . > "$destino/archivos.tar.gz"
echo "Respaldando licencia"
dc exec -T inout-api tar -C /app/licencia -czf - . > "$destino/licencia.tar.gz"

cp .env "$destino/env.respaldo" && chmod 600 "$destino/env.respaldo"
echo "Respaldo listo en $ONPREM_DIR/$destino"
