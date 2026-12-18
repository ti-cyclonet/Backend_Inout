#!/bin/sh
# Arma el paquete de instalación SIN internet (lo corre CycloNet, con buena conexión;
# normalmente lo corre GitHub Actions: .github/workflows/onprem-paquete.yml).
#   sh scripts/empaquetar.sh 1.0.0
# Construye las imágenes de esa versión y deja dist/inout-onprem-<versión>.tar.gz con:
#   - onprem/imagenes.tar: las 4 imágenes docker (docker save)
#   - onprem/imagenes.firma: SHA-256 de imagenes.tar firmado (si hay llave, ver abajo)
#   - onprem/version.json: versión y commits exactos de cada repositorio
#   - onprem/: compose, nginx, scripts e instructivo
# En el sitio: descomprimir y `sh scripts/instalar.sh --archivo imagenes.tar`.
#
# De qué código sale cada imagen (por defecto, la versión misma como rama o tag):
#   INOUT_GIT_REF / FRONTEND_GIT_REF / AUTHORIZA_GIT_REF   rama, tag o commit de cada repo
#   INOUT_CONTEXT / FRONTEND_CONTEXT / AUTHORIZA_CONTEXT   (o en .env) carpetas locales, para pruebas
# Firma: PAQUETE_LLAVE_PRIVADA=/ruta/llave.pem (Ed25519, la de licencias). Sin ella el
# paquete sale sin firma y instalar.sh lo rechaza salvo INOUT_PERMITIR_SIN_FIRMA=1.
. "$(dirname -- "$0")/comun.sh"

version="${1:-}"
[ -n "$version" ] || { echo "Uso: sh scripts/empaquetar.sh <versión>"; exit 1; }
case "$version" in
  *[!A-Za-z0-9._-]*) echo "La versión solo admite letras, números, punto, guion y guion bajo: $version"; exit 1 ;;
esac

# Las imágenes se etiquetan con la versión del paquete (cyclonet/inout-api:<versión>)
export INOUT_REF="$version" FRONTEND_REF="$version" AUTHORIZA_REF="$version"
[ -f .env ] || cp .env.example .env.empaquetar
envfile=.env; [ -f .env ] || envfile=.env.empaquetar
for v in INOUT_CONTEXT FRONTEND_CONTEXT AUTHORIZA_CONTEXT; do
  eval "actual=\${$v:-}"
  [ -n "$actual" ] && continue
  val=$(grep -E "^$v=" "$envfile" | tail -n 1 | cut -d= -f2- || true)
  [ -n "$val" ] && export "$v=$val"
done

# Si no hay carpeta local, cada repo se construye desde GitHub en el commit exacto
# de su ref (así el paquete es reproducible aunque la rama avance después).
resolver() {
  # $1 repo, $2 ref -> commit
  # Rama o tag con ese nombre exacto (si es tag anotado, el commit al que apunta)
  sha=$(git ls-remote "https://github.com/ti-cyclonet/$1.git" "refs/heads/$2" "refs/tags/$2" "refs/tags/$2^{}" 2>/dev/null | tail -n 1 | cut -f1)
  case "$2" in
    *[!0-9a-f]*) ;;
    *) [ ${#2} -eq 40 ] && sha="$2" ;;
  esac
  [ -n "$sha" ] || { echo "No encuentro '$2' en ti-cyclonet/$1."; exit 1; }
  echo "$sha"
}
commit_inout=local; commit_frontend=local; commit_authoriza=local
if [ -z "${INOUT_CONTEXT:-}" ]; then
  commit_inout=$(resolver Backend_Inout "${INOUT_GIT_REF:-$version}")
  export INOUT_CONTEXT="https://github.com/ti-cyclonet/Backend_Inout.git#$commit_inout"
fi
if [ -z "${FRONTEND_CONTEXT:-}" ]; then
  commit_frontend=$(resolver Frontend_Inout "${FRONTEND_GIT_REF:-$version}")
  export FRONTEND_CONTEXT="https://github.com/ti-cyclonet/Frontend_Inout.git#$commit_frontend"
fi
if [ -z "${AUTHORIZA_CONTEXT:-}" ]; then
  commit_authoriza=$(resolver Backend_Authoriza "${AUTHORIZA_GIT_REF:-$version}")
  export AUTHORIZA_CONTEXT="https://github.com/ti-cyclonet/Backend_Authoriza.git#$commit_authoriza"
fi
export DB_PASSWORD=x JWT_SECRET=x INTERNAL_API_KEY=x

echo "Construyendo versión $version..."
echo "  InOut API:  $INOUT_CONTEXT"
echo "  InOut web:  $FRONTEND_CONTEXT"
echo "  Authoriza:  $AUTHORIZA_CONTEXT"
docker compose --env-file "$envfile" build --pull
docker pull postgres:16-alpine

salida="dist/inout-onprem-$version"
rm -rf "$salida" && mkdir -p "$salida/onprem"
docker save -o "$salida/imagenes.tar" \
  postgres:16-alpine \
  "cyclonet/authoriza-api:$version" "cyclonet/inout-api:$version" "cyclonet/inout-web:$version"

# El paquete con la versión fijada en .env.example (sin .env ni respaldos)
tar -cf - --exclude=./.env --exclude=./.env.empaquetar --exclude=./respaldos --exclude=./dist --exclude='./certs/*.pem' . | tar -xf - -C "$salida/onprem"
ejemplo="$salida/onprem/.env.example"
sed -i.bak -e "s/^INOUT_REF=.*/INOUT_REF=$version/" -e "s/^FRONTEND_REF=.*/FRONTEND_REF=$version/" -e "s/^AUTHORIZA_REF=.*/AUTHORIZA_REF=$version/" "$ejemplo"
rm -f "$ejemplo.bak" .env.empaquetar
# Si después se actualiza por internet sin indicar versión, reconstruye estos mismos commits
if [ "$commit_inout$commit_frontend$commit_authoriza" != locallocallocal ]; then
  {
    echo
    echo "# Código exacto de esta versión (lo escribió empaquetar.sh; actualizar.sh <versión> lo cambia)"
    [ "$commit_inout" = local ] || echo "INOUT_CONTEXT=$INOUT_CONTEXT"
    [ "$commit_frontend" = local ] || echo "FRONTEND_CONTEXT=$FRONTEND_CONTEXT"
    [ "$commit_authoriza" = local ] || echo "AUTHORIZA_CONTEXT=$AUTHORIZA_CONTEXT"
  } >> "$ejemplo"
fi
mv "$salida/imagenes.tar" "$salida/onprem/imagenes.tar"

cat > "$salida/onprem/version.json" <<EOF
{
  "version": "$version",
  "fecha": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "commits": {
    "Backend_Inout": "$commit_inout",
    "Frontend_Inout": "$commit_frontend",
    "Backend_Authoriza": "$commit_authoriza"
  }
}
EOF

if [ -n "${PAQUETE_LLAVE_PRIVADA:-}" ]; then
  firmar_imagenes "$salida/onprem/imagenes.tar" "$version" "$PAQUETE_LLAVE_PRIVADA"
else
  echo "AVISO: sin PAQUETE_LLAVE_PRIVADA el paquete sale SIN firma (solo para pruebas)."
fi

tar -C dist -czf "dist/inout-onprem-$version.tar.gz" "inout-onprem-$version"
rm -rf "$salida"
echo "Paquete listo: $ONPREM_DIR/dist/inout-onprem-$version.tar.gz"
