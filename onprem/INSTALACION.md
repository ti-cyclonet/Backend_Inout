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

Hay dos formas de instalar y actualizar:

- **Sin internet en el sitio (recomendada para clientes con conexión
  inestable):** CycloNet arma un paquete con las imágenes ya construidas
  (`scripts/empaquetar.sh`) y se lleva en USB o se descarga cuando haya red.
  Ver [Instalación sin internet](#instalación-sin-internet).
- **Con buena conexión:** las imágenes se construyen en el servidor desde los
  repositorios públicos de CycloNet (`Backend_Inout`, `Frontend_Inout`,
  `Backend_Authoriza`) en la versión indicada en `.env`.

En el día a día InOut no necesita internet: el inicio de sesión, los usuarios
y los roles los atiende el Authoriza local, y el plan (sector, funciones y
cantidades) sale del **archivo de licencia** firmado que entrega CycloNet (ver
[Licencia](#licencia)).

## Requisitos

- Linux x86-64 (Ubuntu 22.04/24.04, Debian 12 o similar). También sirve
  Windows/macOS con Docker Desktop para pruebas.
- 2 vCPU, **4 GB de RAM** (la compilación del frontend es lo más pesado) y
  20 GB de disco.
- Docker Engine 24+ con el plugin `docker compose` (v2).
- Internet solo si se construye en el servidor. Con el paquete de imágenes no
  hace falta internet en ningún momento (solo Docker ya instalado).
- `openssl` 3 (viene en Ubuntu 22.04+ y Debian 12) para verificar la firma del
  paquete sin internet.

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

4. Envía a CycloNet el **código de la instalación** que muestra `instalar.sh` al
   terminar. Con él, CycloNet emite el archivo de licencia (`.lic`), que solo
   funciona en este servidor. Instálalo:

   ```bash
   sh scripts/licencia.sh /ruta/a/inout-empresa-2027-12-31.lic
   ```

   Sin licencia InOut no abre ninguna pantalla (solo la de licencia).

5. Crea la empresa y su usuario administrador:

   ```bash
   sh scripts/crear-empresa.sh
   ```

   Pide la razón social, el documento, el correo y la contraseña del
   administrador. El plan, las funciones y los límites los define la licencia
   (en Authoriza local la empresa queda con el paquete técnico INOUT ON-PREMISE,
   sin facturación; no se cobra nada desde el servidor).

   Revisa cada dato al escribirlo y al final muestra un resumen para corregir
   cualquiera: **no se crea nada hasta confirmarlo**. La contraseña no puede ser
   la temporal del sistema (`1234567890`). Si un intento anterior quedó a medias,
   repite el comando con el mismo correo o documento y se completa con los datos
   nuevos.

6. Abre `PUBLIC_URL` en el navegador e inicia sesión con ese correo. Desde
   **Usuarios** el administrador crea las cuentas del resto del equipo (entran
   con la contraseña temporal `1234567890` y el sistema les pide cambiarla).

> Guarda una copia del archivo `.env` en un lugar seguro: tiene las claves de
> la base de datos y de las sesiones. Sin él no se pueden restaurar los datos.

## Instalación sin internet

**En CycloNet:** el paquete lo arma y lo firma GitHub Actions al poner un tag
`onprem-v<versión>`. Se entrega desde Authoriza (contrato → **Instalador
y licencia**) con un enlace que vence; el `.lic` se emite después, con el código
que muestra la instalación. Todo el proceso,
y la configuración de AWS que necesita, está en [DISTRIBUCION.md](DISTRIBUCION.md).

Deja `inout-onprem-<versión>.tar.gz` (≈400 MB), que trae:
- las cuatro imágenes (`imagenes.tar`) y su firma (`imagenes.firma`);
- los commits exactos de cada repositorio (`version.json`);
- la carpeta `onprem/`, con la versión ya fijada en `.env.example`.

Para pruebas puede armarse a mano con `sh scripts/empaquetar.sh <versión>`. Sin
`PAQUETE_LLAVE_PRIVADA` sale sin firma, y entonces solo se instala con
`INOUT_PERMITIR_SIN_FIRMA=1`.

**En el sitio** (Docker ya instalado; el instalador de Docker también puede
llevarse en la USB, ver la documentación de Docker para instalar paquetes .deb
sin conexión):

```bash
tar -xzf inout-onprem-1.2.0.tar.gz
cd inout-onprem-1.2.0/onprem
cp .env.example .env && nano .env      # PUBLIC_URL y puertos
sh scripts/instalar.sh --archivo imagenes.tar   # al final muestra el código: envíalo a CycloNet
sh scripts/licencia.sh /media/usb/inout-empresa-2027-12-31.lic
sh scripts/crear-empresa.sh
```

Para actualizar sin internet, descomprime el paquete de la nueva versión en una
carpeta **distinta** a la de la instalación y ejecútalo desde ahí:

```bash
cd /ruta/de/la/instalacion/onprem
sh scripts/verificar-paquete.sh ~/inout-onprem-1.3.0.tar.gz   # con su .firma al lado
tar -xzf ~/inout-onprem-1.3.0.tar.gz -C ~
cd ~/inout-onprem-1.3.0/onprem
sh scripts/actualizar.sh --paquete                            # encuentra sola la instalación actual
```

Si no la encuentra, indícale la carpeta:
`sh scripts/actualizar.sh --paquete /ruta/de/la/instalacion/onprem`.
Sirve para cualquier versión instalada, también la 1.0.0. InOut deja de responder
unos minutos mientras se reinicia.

`instalar.sh` y `actualizar.sh` comprueban primero que las imágenes
estén firmadas por CycloNet y que no cambiaron. Si la firma no cuadra, se
detienen sin tocar nada. `actualizar.sh` además hace el respaldo, renueva
`docker-compose.yml`, `nginx/` y `scripts/`, carga las imágenes, fija la versión
en `.env` y reinicia. Conserva tu `.env`, `certs/` y `docker-compose.override.yml`;
los archivos anteriores quedan en `respaldos/configuracion-*.tar.gz`. Si cambiaste
`docker-compose.yml` a mano, pasa esos cambios a `docker-compose.override.yml`
para que las actualizaciones no los reemplacen.

### Reinstalar sobre datos anteriores

Los datos viven en Docker, no en la carpeta del instalador: borrar la carpeta no
los borra. Si `instalar.sh` encuentra datos de una instalación anterior, los
conserva y les pone la clave del `.env` nuevo. Para empezar de cero (**borra todos
los datos, sin vuelta atrás**): `docker compose down -v` y luego `instalar.sh`.

## Licencia

La gestión comercial va en la nube: el cliente tiene su contrato de InOut en
Authoriza de CycloNet y paga sus facturas en FactoNet, como cualquier cliente.
Cuando el cliente ya instaló y envía el código de su servidor, CycloNet emite un
**archivo de licencia** (`.lic`) firmado a partir de ese contrato y amarrado a
ese código. Lleva el cliente, el sector del negocio, las
funciones incluidas (`fCaja`, `fLotes`, `fMesas`…), las cantidades (`n*`) y la
vigencia. El servidor solo verifica la firma: no necesita internet, y el
archivo no se puede editar (si se modifica, deja de valer).

- **Ver el estado:** `sh scripts/licencia.sh`, o en la app, en `/licencia`.
- **Renovar o cambiar de plan:** CycloNet emite un archivo nuevo; se instala
  con `sh scripts/licencia.sh archivo.lic` o desde la app (`/licencia`, solo
  el administrador). Las funciones del plan se aplican en el siguiente minuto;
  cada negocio sigue prendiendo o apagando las suyas en Configuración ›
  Funciones de mi negocio.
- **Aviso:** desde 15 días antes del vencimiento, la app avisa al entrar.
- **Vencida o inválida:** bloqueo total. Nadie puede operar; solo se ve la
  pantalla de licencia, donde el administrador instala la nueva. Los datos no se
  tocan.
- Atrasar la hora del servidor no extiende la vigencia.
- **Cambio de servidor:** si se restaura un respaldo completo en el equipo nuevo,
  el código y la licencia van en él. Si se instala desde cero, el código cambia:
  envíalo a CycloNet para que emita la licencia de ese servidor.
- **Código de la instalación:** cada servidor tiene uno propio, por ejemplo
  `7K2M-QX9D-4HVA-R8TN`. Lo muestran `instalar.sh`, `sh scripts/licencia.sh` y
  la pantalla `/licencia`. Toda licencia se emite para un código y solo sirve en ese
  servidor: si se copia a otro equipo, queda inválida. El código se guarda con
  la licencia y viaja en los respaldos; una instalación nueva desde cero tiene
  un código nuevo.

### Licencia de prueba (30 días)

Para que un cliente nuevo pruebe InOut en su servidor antes de contratar:

1. Se instala como siempre (`instalar.sh`) y se crea la empresa
   (`crear-empresa.sh`, que pregunta el **tipo de negocio**: restaurante, moda,
   ferretería, etc.). No trae datos de ejemplo: la empresa y su sector son los
   del cliente.
2. El cliente o el técnico pasa a CycloNet el **código de la instalación** y el
   NIT o documento del cliente.
3. En Authoriza → **Contratos** → **Licencia de prueba en sitio**, CycloNet
   emite el `.lic`. Es válido 30 días, incluye todas las funciones (también las
   que salgan después) y no tiene topes de cantidad.
4. Se instala como cualquier licencia.

La prueba es **exclusiva** (solo sirve en la instalación de ese código) y **no
reutilizable**: Authoriza emite **una sola** prueba por documento del cliente y
una sola por código de instalación. Al vencer queda el bloqueo total, como con
cualquier licencia. Para seguir, el cliente contrata y CycloNet le emite la
licencia de su contrato, que reemplaza la de prueba sin perder datos.

**Emitir una licencia (CycloNet):** con el contrato del cliente ACTIVO en
Authoriza, y con la sesión de un `adminAuthoriza`:

```bash
ADMIN_TOKEN=<jwt> node scripts/emitir-licencia.js <contractId> 2027-12-31 --codigo 7K2M-QX9D-4HVA-R8TN
```

El contrato recuerda el código: para renovar no hace falta `--codigo`. Si el
cliente cambió de servidor, pasa el código nuevo y agrega `--cambiar-servidor`.

Deja `inout-<cliente>-2027-12-31.lic` en la carpeta actual. Requiere
`ONPREM_LICENSE_PRIVATE_KEY` (clave privada Ed25519) en el Authoriza de la nube.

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
subidas (`archivos.tar.gz`), la licencia (`licencia.tar.gz`) y una copia del
`.env`. **Copia esa carpeta fuera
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
Sin internet tampoco cargan los mapas (OpenStreetMap) ni los videos de
productos enlazados a YouTube/Instagram; el resto de InOut funciona igual.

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
- **`crear-empresa.sh` dice que el correo ya está registrado, pero la empresa no
  se terminó de crear** (1.1.0 y anteriores): entra con la contraseña temporal
  `1234567890`, que el sistema pide cambiar, o usa el `crear-empresa.sh` de una
  versión más nueva, que completa el registro.
- **La página carga pero no inicia sesión:** confirma que entras por la misma
  dirección de `PUBLIC_URL` y revisa `docker compose logs web`.
- **El puerto 80 está ocupado:** cambia `HTTP_PORT` en `.env` y ejecuta
  `docker compose up -d`.
