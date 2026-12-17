#!/bin/sh
# Arma el paquete de instalación SIN internet (lo corre CycloNet, con buena conexión).
#   sh scripts/empaquetar.sh v2027.01
# Construye las imágenes de esa versión y deja dist/inout-onprem-<versión>.tar.gz con:
#   - imagenes.tar: las 4 imágenes docker (docker save)
#   - onprem/: compose, nginx, scripts e instructivo
# En el sitio: descomprimir y `sh scripts/instalar.sh --archivo imagenes.tar`.
. "$(dirname -- "$0")/comun.sh"

version="${1:-}"
[ -n "$version" ] || { echo "Uso: sh scripts/empaquetar.sh <rama o tag>"; exit 1; }

# Contextos de build: los de .env si existen (p. ej. carpetas locales), si no GitHub
export INOUT_REF="$version" FRONTEND_REF="$version" AUTHORIZA_REF="$version"
[ -f .env ] || cp .env.example .env.empaquetar
envfile=.env; [ -f .env ] || envfile=.env.empaquetar
for v in INOUT_CONTEXT FRONTEND_CONTEXT AUTHORIZA_CONTEXT; do
  val=$(grep -E "^$v=" "$envfile" | tail -n 1 | cut -d= -f2- || true)
  [ -n "$val" ] && export "$v=$val"
done
export DB_PASSWORD=x JWT_SECRET=x INTERNAL_API_KEY=x

echo "Construyendo versión $version..."
docker compose --env-file "$envfile" build --pull
docker pull postgres:16-alpine

salida="dist/inout-onprem-$version"
rm -rf "$salida" && mkdir -p "$salida/onprem"
docker save -o "$salida/imagenes.tar" \
  postgres:16-alpine \
  "cyclonet/authoriza-api:$version" "cyclonet/inout-api:$version" "cyclonet/inout-web:$version"

# El paquete con la versión fijada en .env.example (sin .env ni respaldos)
tar -cf - --exclude=./.env --exclude=./.env.empaquetar --exclude=./respaldos --exclude=./dist --exclude='./certs/*.pem' . | tar -xf - -C "$salida/onprem"
sed -i.bak -e "s/^INOUT_REF=.*/INOUT_REF=$version/" -e "s/^FRONTEND_REF=.*/FRONTEND_REF=$version/" -e "s/^AUTHORIZA_REF=.*/AUTHORIZA_REF=$version/" "$salida/onprem/.env.example"
rm -f "$salida/onprem/.env.example.bak" .env.empaquetar
mv "$salida/imagenes.tar" "$salida/onprem/imagenes.tar"

tar -C dist -czf "dist/inout-onprem-$version.tar.gz" "inout-onprem-$version"
rm -rf "$salida"
echo "Paquete listo: $ONPREM_DIR/dist/inout-onprem-$version.tar.gz"
