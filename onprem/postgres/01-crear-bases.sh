#!/bin/sh
# Crea las bases de Authoriza e InOut la primera vez que arranca PostgreSQL
# (volumen vacío). Las tablas las crean los backends al iniciar (synchronize).
set -eu
for db in "$AUTHORIZA_DB_NAME" "$INOUT_DB_NAME"; do
  echo "Creando base de datos $db"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -c "CREATE DATABASE \"$db\" OWNER \"$POSTGRES_USER\""
done
