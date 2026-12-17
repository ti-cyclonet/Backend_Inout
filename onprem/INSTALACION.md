# InOut on-premise: instalación y actualización

Esta guía instala InOut en un **servidor propio**: una máquina del cliente
dentro de su red privada o VPN, o un VPS al que se entra por VPN. Es
independiente del despliegue en la nube de CycloNet (AWS): la instalación tiene
su propia base de datos, su propio Authoriza (usuarios, roles y contratos) y no
necesita salir a internet para operar.

## Qué se instala

| Servicio | Qué hace |
|---|---|
| `db` | PostgreSQL 16 con dos bases: `AuthorizaDB` e `InoutDB`. No se publica fuera del servidor. |
| `authoriza-api` | Inicio de sesión, usuarios, roles y el contrato de la empresa. |
| `inout-api` | API de InOut. Las imágenes que se suben (productos, logo, comprobantes) se guardan en el servidor (volumen `inout-files`). |
| `web` | nginx: sirve la aplicación web y reenvía `/api/auth/` a Authoriza y `/api/inventory/` a InOut, en el mismo origen. HTTP siempre; HTTPS si se ponen certificados. |

Las imágenes se construyen desde los repositorios públicos de CycloNet
(`Backend_Inout`, `Frontend_Inout`, `Backend_Authoriza`) en la versión indicada
en `.env`.

## Requisitos

- Linux x86-64 (Ubuntu 22.04/24.04, Debian 12 o similar). También sirve
  Windows/macOS con Docker Desktop para pruebas.
- 2 vCPU, **4 GB de RAM** (la compilación del frontend es lo más pesado) y
  20 GB de disco.
- Docker Engine 24+ con el plugin `docker compose` (v2).
- Salida a internet **durante la instalación y las actualizaciones** (para
  descargar las imágenes base, el código y las dependencias). Después InOut
  funciona sin internet.

Instalar Docker en Ubuntu/Debian:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # cierra sesión y vuelve a entrar
```

## Instalación

1. Copia la carpeta `onprem/` al servidor (o clona el repositorio):

   ```bash
   git clone https://github.com/ti-cyclonet/Backend_Inout.git
   cd Backend_Inout/onprem
   ```

2. Crea la configuración y revísala:

   ```bash
   cp .env.example .env
   nano .env
   ```

   Lo mínimo es `PUBLIC_URL`: la dirección con la que los usuarios abrirán
   InOut, por ejemplo `http://192.168.1.50` o `https://inout.miempresa.local`.
   Si el puerto 80 está ocupado, cambia `HTTP_PORT` (y agrégalo a
   `PUBLIC_URL`, p. ej. `http://192.168.1.50:8080`).
   Deja vacíos `DB_PASSWORD`, `JWT_SECRET`, `INTERNAL_API_KEY` y
   `SUPERADMIN_PASSWORD`: el instalador los genera.

3. Instala (la primera vez tarda entre 10 y 20 minutos):

   ```bash
   sh scripts/instalar.sh
   ```

4. Crea la empresa y su usuario administrador:

   ```bash
   sh scripts/crear-empresa.sh
   ```

   Pide la razón social, el documento, el correo y la contraseña del
   administrador. La empresa queda con el plan **InOut On-Premise**: todos los
   módulos, sin límites y sin facturación de CycloNet.

5. Abre `PUBLIC_URL` en el navegador e inicia sesión con ese correo. Desde
   **Usuarios** el administrador crea las cuentas del resto del equipo (entran
   con la contraseña temporal `1234567890` y el sistema les pide cambiarla).

> Guarda una copia del archivo `.env` en un lugar seguro: tiene las claves de
> la base de datos y de las sesiones. Sin él no se pueden restaurar los datos.

## HTTPS (opcional)

1. Copia el certificado del servidor en `certs/`:
   - `certs/fullchain.pem`: certificado con la cadena intermedia.
   - `certs/privkey.pem`: clave privada.
2. Si quieres que todo el tráfico vaya por HTTPS, pon `HTTPS_REDIRECT=true` y
   cambia `PUBLIC_URL` a `https://...` en `.env`.
3. Aplica los cambios: `docker compose up -d && docker compose restart web`.

Sin certificados, nginx atiende solo HTTP. En una red interna puedes usar un
certificado de la CA de la empresa o uno autofirmado (los navegadores
mostrarán una advertencia si no confían en la CA).

## Acceso por VPN

InOut solo necesita que los usuarios lleguen al puerto HTTP/HTTPS del servidor.

- **Servidor en la red del cliente:** los equipos de la oficina entran por la
  IP local; los remotos, por la VPN de la empresa.
- **VPS:** publica los puertos solo en la interfaz de la VPN (p. ej.
  WireGuard). Por ejemplo, en `docker-compose.yml`:
  `"10.8.0.1:${HTTP_PORT:-80}:80"`. También puedes cerrar los puertos con el
  firewall del proveedor y dejar abierto solo el de la VPN.

No publiques el puerto de PostgreSQL: la base de datos solo es accesible
dentro de la red interna de Docker.

## Actualizar

```bash
cd Backend_Inout/onprem
git pull                                # trae los cambios del paquete (compose, scripts)
sh scripts/actualizar.sh                # reconstruye las versiones de .env (por defecto master)
sh scripts/actualizar.sh v2027.01       # o fija una versión (tag) en los tres repositorios
```

`actualizar.sh` hace primero un respaldo completo, luego reconstruye las
imágenes y reinicia los servicios. Las tablas y columnas nuevas las crean los
backends al arrancar. Los datos (volúmenes `db-data` e `inout-files`) se
conservan.

Para volver a la versión anterior: `sh scripts/actualizar.sh <versión anterior>`.
Si la actualización cambió datos, restaura además el respaldo que hizo antes.

## Respaldos

```bash
sh scripts/respaldar.sh
```

Crea `respaldos/AAAAMMDD-HHMMSS/` con las dos bases (`*.dump`), las imágenes
subidas (`archivos.tar.gz`) y una copia del `.env`. **Copia esa carpeta fuera
del servidor.** Para programarlo cada noche a las 2 a. m. (`crontab -e`):

```
0 2 * * * cd /ruta/a/Backend_Inout/onprem && sh scripts/respaldar.sh >> respaldos/cron.log 2>&1
```

Restaurar (reemplaza los datos actuales):

```bash
sh scripts/restaurar.sh respaldos/AAAAMMDD-HHMMSS
```

## Operación diaria

```bash
docker compose ps                  # estado de los servicios
docker compose logs -f inout-api   # registros de un servicio
docker compose restart web         # reiniciar un servicio
docker compose down                # detener todo (los datos se conservan)
docker compose up -d               # volver a iniciar
```

Los servicios se reinician solos si el servidor se reinicia
(`restart: unless-stopped`).

## Qué no incluye esta instalación

Estas funciones dependen de servicios en la nube y quedan desactivadas, salvo
que se configuren en `.env` (y el servidor tenga salida a internet):

| Función | Cómo activarla |
|---|---|
| Correos (recuperar contraseña, avisos, recibos por correo) | `SMTP_*` |
| Foto de perfil del usuario | `CLOUDINARY_*` (las imágenes de InOut no lo necesitan) |
| Asistente con IA | `GOOGLE_GENAI_API_KEY` |
| Notificaciones push | `VAPID_*` |

No hacen parte de la instalación: domicilios con Shotra, el portal de pagos
FactoNet, la facturación de CycloNet y el MarketPlace público de la nube.

Sin correo configurado, si un usuario olvida su contraseña, asígnale una nueva
desde el servidor:

```bash
sh scripts/cambiar-clave.sh usuario@empresa.com
```

## Solución de problemas

- **La compilación se detiene por memoria:** usa un servidor con 4 GB de RAM o
  agrega swap (`sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile &&
  sudo mkswap /swapfile && sudo swapon /swapfile`).
- **"Authoriza no respondió":** revisa `docker compose logs authoriza-api`. La
  primera vez crea todas las tablas y puede tardar uno o dos minutos.
- **La página carga pero no inicia sesión:** confirma que entras por la misma
  dirección de `PUBLIC_URL` y revisa `docker compose logs web`.
- **El puerto 80 está ocupado:** cambia `HTTP_PORT` en `.env` y ejecuta
  `docker compose up -d`.
