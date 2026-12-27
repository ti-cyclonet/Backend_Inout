#!/bin/sh
# Actualiza InOut on-premise a otra versión.
#   sh scripts/actualizar.sh              # reconstruye las ramas/tags de .env (trae lo último)
#   sh scripts/actualizar.sh v2027.01     # fija INOUT_REF, FRONTEND_REF y AUTHORIZA_REF a ese tag
#
# Sin internet, con un paquete de empaquetar.sh. Desde la carpeta onprem/ del paquete NUEVO:
#   sh scripts/actualizar.sh --paquete                        # busca la instalación de este servidor
#   sh scripts/actualizar.sh --paquete /ruta/actual/onprem    # o se le indica
# También desde la instalación actual (con una versión 1.1.0 o posterior ya instalada):
#   sh scripts/actualizar.sh --archivo /media/usb/inout-onprem-1.2.0/onprem/imagenes.tar
# Las dos verifican la firma de las imágenes (imagenes.firma) antes de tocar nada y renuevan
# además docker-compose.yml, nginx/ y scripts/. No tocan .env (salvo la versión), certs/ ni
# docker-compose.override.yml.
# Antes de actualizar saca un respaldo de las bases y de las imágenes subidas.

# Rutas absolutas: comun.sh se cambia a la carpeta de los scripts
modo=""; ruta=""
case "${1:-}" in
  --archivo)
    modo=archivo
    [ -f "${2:-}" ] || { echo "No existe el archivo de imágenes: ${2:-}"; exit 1; }
    ruta="$(CDPATH= cd -- "$(dirname -- "$2")" && pwd)/$(basename -- "$2")" ;;
  --paquete)
    modo=paquete
    if [ -n "${2:-}" ]; then
      [ -d "$2" ] || { echo "No existe la carpeta de la instalación: $2"; exit 1; }
      ruta="$(CDPATH= cd -- "$2" && pwd)"
    fi ;;
esac
. "$(dirname -- "$0")/comun.sh"

if [ "$modo" = paquete ]; then
  [ -f imagenes.tar ] || { echo "Ejecuta --paquete desde la carpeta onprem/ del paquete nuevo (la que trae imagenes.tar)."; exit 1; }
  if [ -z "$ruta" ]; then
    ruta=$(docker ps -a --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:-inout-onprem}" \
      --format '{{.Label "com.docker.compose.project.working_dir"}}' | head -n 1)
  fi
  if [ ! -f "$ruta/.env" ] || [ ! -f "$ruta/docker-compose.yml" ]; then
    echo "No encuentro la instalación actual. Indica su carpeta (la que tiene .env):"
    echo "  sh scripts/actualizar.sh --paquete /ruta/de/la/instalacion/onprem"
    exit 1
  fi
  ruta=$(CDPATH= cd -- "$ruta" && pwd) # en Windows, Docker la da como C:\...
  [ "$ruta" != "$ONPREM_DIR" ] || { echo "Esta carpeta ya es la instalación. Descomprime el paquete nuevo en otra parte."; exit 1; }
  echo "Instalación actual: $ruta"
  verificar_imagenes "$ONPREM_DIR/imagenes.tar"

  # Respaldo con los archivos actuales; si falla, no se ha cambiado nada
  sh "$ruta/scripts/respaldar.sh"
  copia="$ruta/respaldos/configuracion-$(date +%Y%m%d-%H%M%S).tar.gz"
  tar -C "$ruta" -czf "$copia" docker-compose.yml .env.example nginx postgres scripts
  echo "Archivos anteriores del instalador guardados en $copia"
  tar -cf - --exclude=./.env --exclude=./certs --exclude=./respaldos --exclude=./dist \
    --exclude=./imagenes.tar --exclude=./imagenes.firma --exclude=./docker-compose.override.yml . | tar -xf - -C "$ruta"
  export INOUT_PASO_PAQUETE=1
  exec sh "$ruta/scripts/actualizar.sh" --archivo "$ONPREM_DIR/imagenes.tar"
fi

archivo=""
if [ "$modo" = archivo ]; then
  archivo="$ruta"
  paquete=$(dirname -- "$archivo")
  # El paquete completo se instala con sus propios scripts (los anteriores a 1.1.0 no lo saben hacer)
  if [ "${INOUT_PASO_PAQUETE:-}" != 1 ] && [ "$paquete" != "$ONPREM_DIR" ] && grep -q -- '--paquete)' "$paquete/scripts/actualizar.sh" 2>/dev/null; then
    exec sh "$paquete/scripts/actualizar.sh" --paquete "$ONPREM_DIR"
  fi
  # La versión del paquete viene en el nombre de sus imágenes (cyclonet/inout-api:<versión>)
  version=$(tar -xOf "$archivo" manifest.json | tr ',' '\n' | sed -n 's/.*cyclonet\/inout-api:\([^"]*\)".*/\1/p' | head -n 1)
  [ -n "$version" ] || { echo "El archivo no trae la imagen cyclonet/inout-api."; exit 1; }
  # Antes de tocar nada: que las imágenes sean de CycloNet y de esa versión
  verificar_imagenes "$archivo" "$version"
  set -- "$version"
fi

# Con --paquete el respaldo ya se hizo, antes de cambiar los archivos
[ "${INOUT_PASO_PAQUETE:-}" = 1 ] || sh "$ONPREM_DIR/scripts/respaldar.sh"

# Antes de fijar la versión: si la carga falla (p. ej. disco lleno), todo sigue como estaba
if [ -n "$archivo" ]; then
  echo "Cargando imágenes desde $archivo..."
  docker load < "$archivo"
fi

if [ -n "${1:-}" ]; then
  poner_env INOUT_REF "$1"
  poner_env FRONTEND_REF "$1"
  poner_env AUTHORIZA_REF "$1"
  # Los commits que fijó el paquete anterior ya no aplican: van los del nuevo
  # (.env.example del paquete) o, por internet, los de la versión pedida
  for v in INOUT_CONTEXT FRONTEND_CONTEXT AUTHORIZA_CONTEXT; do
    case "$(leer_env "$v")" in
      ''|https://github.com/*)
        nuevo=""
        [ -z "$archivo" ] || nuevo=$(sed -n "s/^$v=//p" "$(dirname -- "$archivo")/.env.example" 2>/dev/null | tail -n 1)
        if [ -n "$nuevo" ] || [ -n "$(leer_env "$v")" ]; then poner_env "$v" "$nuevo"; fi ;;
    esac
  done
  echo "Versión fijada en .env: $1"
fi

# Las tablas nuevas o columnas nuevas las crea cada backend al arrancar (synchronize).
if [ -n "$archivo" ]; then
  asegurar_bases
  dc up -d --no-build
else
  echo "Construyendo la nueva versión..."
  dc build --pull --no-cache
  asegurar_bases
  dc up -d
fi
esperar_authoriza
esperar_inout
dc image prune -f >/dev/null 2>&1 || true
echo "Actualización terminada."
