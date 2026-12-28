#!/bin/sh
# Instala InOut on-premise desde cero (o completa una instalación a medias).
#   sh scripts/instalar.sh                       # construye las imágenes (requiere internet)
#   sh scripts/instalar.sh --archivo imagenes.tar   # sin internet: carga las imágenes del paquete
#                                                   # (antes verifica imagenes.firma de CycloNet)
# 1) crea .env desde .env.example y genera las claves vacías,
# 2) construye las imágenes, 3) levanta los servicios,
# 4) asegura el superadministrador sembrado por Authoriza.
. "$(dirname -- "$0")/comun.sh"

command -v docker >/dev/null 2>&1 || { echo "Falta Docker. Instálalo primero (ver INSTALACION.md)."; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Falta el plugin 'docker compose' (v2)."; exit 1; }

if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  echo "Creado .env a partir de .env.example"
fi

for var in DB_PASSWORD JWT_SECRET INTERNAL_API_KEY SUPERADMIN_PASSWORD; do
  if [ -z "$(leer_env "$var")" ]; then
    case "$var" in
      JWT_SECRET) valor=$(aleatorio 64) ;;
      *) valor=$(aleatorio 32) ;;
    esac
    poner_env "$var" "$valor"
    echo "Generado $var en .env"
  fi
done

if [ "${1:-}" = "--archivo" ]; then
  [ -f "${2:-}" ] || { echo "No existe el archivo de imágenes: ${2:-}"; exit 1; }
  verificar_imagenes "$2"
  echo "Cargando imágenes desde $2..."
  docker load < "$2"
  asegurar_bases
  dc up -d --no-build
else
  echo "Construyendo imágenes (la primera vez tarda varios minutos)..."
  dc build
  asegurar_bases
  dc up -d
fi
esperar_authoriza
esperar_inout

node_authoriza "$ONPREM_DIR/scripts/asegurar-superadmin.js" -e SUPERADMIN_PASSWORD="$(leer_env SUPERADMIN_PASSWORD)"

url=$(leer_env PUBLIC_URL)
codigo=$(dc exec -T inout-api node -e 'console.log(require("./dist/onprem-license/onprem-license").onpremLicense.installationCode())' 2>/dev/null | tr -d '\r' || true)
echo
echo "InOut está corriendo en ${url:-http://localhost}"
case "$url" in
  ''|*//localhost*) echo "AVISO: PUBLIC_URL (.env) es localhost: desde otros equipos no abrirán los enlaces de los correos."
     echo "  Pon ahí la dirección de este servidor y ejecuta: docker compose up -d" ;;
esac
echo "Código de esta instalación: ${codigo:-(ver sh scripts/licencia.sh)}"
echo "  CycloNet lo necesita para emitir la licencia (también la de prueba de 30 días)."
echo "Siguientes pasos:"
echo "  1. Envía el código a CycloNet e instala la licencia que te entregue:  sh scripts/licencia.sh /ruta/al/archivo.lic"
echo "  2. Crea la empresa y su administrador:  sh scripts/crear-empresa.sh"
