#!/bin/sh
# Arma la configuración de nginx de InOut on-premise y arranca nginx.
#  - HTTP siempre (puerto 80 del contenedor).
#  - HTTPS (443) si existen certs/fullchain.pem y certs/privkey.pem.
#  - HTTPS_REDIRECT=true: con HTTPS activo, HTTP redirige a HTTPS.
set -eu

src=/opt/inout-nginx
cert=/etc/nginx/certs/fullchain.pem
key=/etc/nginx/certs/privkey.pem
name="${SERVER_NAME:-_}"
https_port="${HTTPS_PORT:-443}"

mkdir -p /etc/nginx/snippets
cp "$src/inout-locations.conf" /etc/nginx/snippets/inout-locations.conf

https=false
if [ -f "$cert" ] && [ -f "$key" ]; then
  https=true
fi

conf=/etc/nginx/conf.d/default.conf
{
  echo "server_tokens off;"
  echo "server {"
  echo "    listen 80;"
  echo "    server_name $name;"
  if [ "$https" = true ] && [ "${HTTPS_REDIRECT:-false}" = true ]; then
    if [ "$https_port" = 443 ]; then
      echo "    location / { return 301 https://\$host\$request_uri; }"
    else
      echo "    location / { return 301 https://\$host:$https_port\$request_uri; }"
    fi
  else
    echo "    include /etc/nginx/snippets/inout-locations.conf;"
  fi
  echo "}"
  if [ "$https" = true ]; then
    echo "server {"
    echo "    listen 443 ssl;"
    echo "    http2 on;"
    echo "    server_name $name;"
    echo "    ssl_certificate $cert;"
    echo "    ssl_certificate_key $key;"
    echo "    ssl_protocols TLSv1.2 TLSv1.3;"
    echo "    ssl_session_cache shared:SSL:10m;"
    echo "    add_header Strict-Transport-Security \"max-age=31536000\" always;"
    echo "    include /etc/nginx/snippets/inout-locations.conf;"
    echo "}"
  fi
} > "$conf"

if [ "$https" = true ]; then
  echo "InOut: HTTPS activo (certificados en certs/)"
else
  echo "InOut: solo HTTP (no hay certs/fullchain.pem y certs/privkey.pem)"
fi

exec /docker-entrypoint.sh nginx -g 'daemon off;'
