# InOut en sitio: distribución de los instaladores

Cómo se publican los instaladores sin internet de InOut en sitio y cómo llegan
a cada cliente. Las instrucciones para instalar en el servidor del cliente están en
[INSTALACION.md](INSTALACION.md).

```
 tag onprem-v1.2.0 ──▶ GitHub Actions ──▶ S3 privado ──▶ Authoriza (nube) ──▶ técnico / cliente
 (Backend_Inout)      empaquetar.sh       inout/1.2.0/…   «Instalador y licencia»  enlace 24–48 h; luego .lic
                      + firma Ed25519     versiones.json  (contrato activo y al día)
```

1. **Publicar.** Un tag `onprem-v<versión>` en Backend_Inout (o una ejecución a
   mano del workflow) arma el paquete en Linux. Lo firma con la llave de las
   licencias y lo sube a un bucket S3 **privado**.
2. **Entregar.** En Authoriza, en un contrato de InOut **activo y sin facturas
   en mora ni vencidas**, la opción **Instalador y licencia** entrega en dos pasos:
   - un enlace firmado de S3 que vence en 24–48 horas;
   - cuando el cliente ya instaló y envía el código de su servidor, el archivo
     `.lic` del contrato, que solo sirve en ese servidor.

   Cada entrega queda registrada: quién la pidió, qué versión, cuándo y, si
   se emitió, con qué licencia y para qué servidor.
3. **Instalar.** `instalar.sh` y `actualizar.sh --archivo` verifican la firma de
   las imágenes antes de cargarlas. `verificar-paquete.sh` comprueba el `.tar.gz`
   completo antes de descomprimirlo.

No se usan GitHub Releases porque los repositorios son públicos.

---

## Versiones: una por paquete, un commit fijo por repositorio

Un paquete tiene **una** versión (`1.2.0`), que es la etiqueta de sus imágenes.
Cada repositorio se construye desde **su propia ref**: rama, tag o commit. El
workflow resuelve cada ref a su **commit exacto** antes de construir. Los tres
commits quedan en `version.json` dentro del paquete y en `versiones.json` del
bucket.

| Disparo | Backend_Inout | Frontend_Inout | Backend_Authoriza |
|---|---|---|---|
| Tag `onprem-v1.2.0` | commit del tag | variable `ONPREM_FRONTEND_REF` (por defecto `master`) | variable `ONPREM_AUTHORIZA_REF` (por defecto `master`) |
| A mano (Run workflow) | `inout_ref` | `frontend_ref` | `authoriza_ref` |

**Por qué así y no el mismo tag en los tres repos:**
- **Ritmos distintos.** Frontend_Inout y Backend_Authoriza se publican cada uno a
  su ritmo. Exigir `onprem-v1.2.0` en los tres obligaría a etiquetar repos que no
  cambiaron, y bastaría que uno se olvidara para que falle la publicación.
- **Reproducible.** Fijar el commit da el mismo resultado que un tag común: el
  paquete sabe exactamente qué código lleva aunque `master` avance después. Ese
  dato sirve para dar soporte.
- **Actualizar por internet.** El `.env.example` del paquete queda con esos
  commits (`*_CONTEXT=…#<commit>`). Un `actualizar.sh` sin versión reconstruye
  exactamente lo instalado; `actualizar.sh <versión>` los reemplaza.

Si alguna vez conviene amarrar una versión de Authoriza o del frontend, se pone
un tag en ese repo y se usa en `ONPREM_AUTHORIZA_REF` / `ONPREM_FRONTEND_REF` o
en la ejecución a mano.

## Qué queda en S3

```
s3://<bucket>/inout/versiones.json                         lista de versiones vigentes (la lee Authoriza)
s3://<bucket>/inout/1.2.0/inout-onprem-1.2.0.tar.gz        el paquete (≈400 MB)
s3://<bucket>/inout/1.2.0/inout-onprem-1.2.0.tar.gz.firma  version, sha256 y firma del .tar.gz
```

Ejemplo de `versiones.json`, con la última versión primero:

```json
{
  "formato": 1,
  "ultima": "1.2.0",
  "actualizado": "2027-01-10T15:00:00Z",
  "versiones": [
    {
      "version": "1.2.0",
      "fecha": "2027-01-10T15:00:00Z",
      "notas": "Qué trae esta versión",
      "archivo": "inout/1.2.0/inout-onprem-1.2.0.tar.gz",
      "firmaArchivo": "inout/1.2.0/inout-onprem-1.2.0.tar.gz.firma",
      "sha256": "…",
      "firma": "…",
      "bytes": 386000000,
      "commits": { "Backend_Inout": "…", "Frontend_Inout": "…", "Backend_Authoriza": "…" }
    }
  ]
}
```

**Versiones viejas.** La lista conserva las últimas `ONPREM_VERSIONES_VIGENTES`
(3 por defecto). Las que salen de la lista se marcan con la etiqueta
`vigente=no`, y la regla de ciclo de vida las borra 30 días después.
`versiones.json` no lleva esa etiqueta, así que nunca se borra.

---

## Configuración única (consola de AWS y GitHub)

Usa la misma región en todo; en los ejemplos es `us-east-1` y el bucket se llama
`cyclonet-instaladores`. Cambia `<CUENTA>` por el número de la cuenta de AWS.

### 1. Bucket S3 privado

S3 → **Create bucket**:
- Nombre: `cyclonet-instaladores` (o el que elijas). Región: `us-east-1`.
- **Object Ownership:** ACLs disabled (Bucket owner enforced).
- **Block all public access:** activado (las 4 casillas).
- **Bucket Versioning:** desactivado. Cada versión del instalador ya tiene su
  propia carpeta, y con el versionado las versiones borradas seguirían ocupando
  espacio.
- **Default encryption:** SSE-S3.

Después, en el bucket → **Management** → **Create lifecycle rule** (dos reglas):

1. `borrar-instaladores-retirados`
   - Scope: *Limit the scope using filters* → **Object tags**: `vigente` = `no`.
   - Action: *Expire current versions of objects* → **30** días.
2. `limpiar-subidas-incompletas`
   - Scope: *Apply to all objects*.
   - Action: *Delete expired object delete markers or incomplete multipart uploads* →
     incomplete multipart uploads: **7** días.

Opcional, para tener constancia de las descargas reales: **Properties** → *Server
access logging* hacia otro bucket. Authoriza registra cuándo se entregó cada
enlace; S3 sería quien registre cuándo se descargó de verdad.

### 2. Proveedor OIDC de GitHub (una sola vez por cuenta)

IAM → **Identity providers** → **Add provider**:
- Tipo: **OpenID Connect**.
- Provider URL: `https://token.actions.githubusercontent.com`.
- Audience: `sts.amazonaws.com`.

### 3. Rol que asume el workflow (sin llaves en GitHub)

IAM → **Roles** → **Create role** → *Web identity* → el proveedor anterior, audience
`sts.amazonaws.com`, organización `ti-cyclonet`, repositorio `Backend_Inout`.
Nombre: `github-inout-onprem-paquete`. Luego reemplaza su **Trust policy** por la
siguiente. Solo el job que corre en el environment `onprem-distribucion` de ese
repositorio puede asumirlo:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::<CUENTA>:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": "repo:ti-cyclonet/Backend_Inout:environment:onprem-distribucion"
      }
    }
  }]
}
```

Agrégale esta política en línea (*Add permissions → Create inline policy → JSON*),
con el nombre `subir-instaladores-inout`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "SubirYMarcarPaquetes",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:PutObjectTagging"],
      "Resource": "arn:aws:s3:::cyclonet-instaladores/inout/*"
    },
    {
      "Sid": "LeerSoloLaListaDeVersiones",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::cyclonet-instaladores/inout/versiones.json"
    },
    {
      "Sid": "SaberSiUnaVersionYaExiste",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::cyclonet-instaladores",
      "Condition": { "StringLike": { "s3:prefix": ["inout/*"] } }
    }
  ]
}
```

El rol solo **escribe** paquetes. Necesita dos permisos de lectura mínimos:
- leer `versiones.json`, para añadirle la versión nueva;
- `ListBucket` sobre `inout/`. Sin él, S3 responde «prohibido» en vez de «no
  existe», y el workflow no podría distinguir una versión nueva de un error de
  permisos.

El rol no puede leer ni descargar los paquetes.

Copia el **ARN** del rol (`arn:aws:iam::<CUENTA>:role/github-inout-onprem-paquete`).

### 4. GitHub: environment, secreto y variables (repo Backend_Inout)

Settings → **Environments** → **New environment** → `onprem-distribucion`:
- **Required reviewers:** tú (cada publicación espera tu aprobación antes de
  tocar la llave).
- **Deployment branches and tags:** *Selected* → agrega la regla de tag `onprem-v*`
  y la rama `master` (para las ejecuciones a mano).
- **Environment secrets:**
  - `ONPREM_LICENSE_PRIVATE_KEY`: el contenido completo de
    `deploy/onprem-license-private.pem` (con sus saltos de línea; también sirve
    en una sola línea con `\n`).
- **Environment variables:**
  - `ONPREM_S3_BUCKET` = `cyclonet-instaladores`
  - `ONPREM_AWS_REGION` = `us-east-1`
  - `ONPREM_AWS_ROLE_ARN` = el ARN del paso 3
  - `ONPREM_VERSIONES_VIGENTES` = `3` (opcional)
  - `ONPREM_FRONTEND_REF` / `ONPREM_AUTHORIZA_REF` = `master` (opcional; para los tags)

> **Sobre la llave.** Es la misma que firma las licencias. Quien la tenga puede
> emitir licencias válidas, así que el environment con aprobación obligatoria y
> limitado a `onprem-v*`/`master` es lo que la protege. Si más personas llegan a
> tener permiso de escritura en el repo, conviene separar una llave solo para
> paquetes: la pública va en `LLAVE_PUBLICA_CYCLONET` de `scripts/comun.sh` y la
> privada en este secreto.

### 5. Authoriza (nube, EC2): leer el bucket y firmar enlaces

Los enlaces deben durar 24–48 horas. Por eso Authoriza firma con **llaves de un
usuario IAM**: un enlace firmado con credenciales temporales, como las del rol de
la instancia EC2, deja de servir cuando esas credenciales vencen, a las pocas horas.

IAM → **Users** → **Create user** `authoriza-instaladores` (sin acceso a consola).
Agrégale una política en línea `leer-instaladores-inout`:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "s3:GetObject",
    "Resource": "arn:aws:s3:::cyclonet-instaladores/inout/*"
  }]
}
```

Luego **Security credentials** → **Create access key** → *Application running
outside AWS*. Guarda el ID y el secreto.

**En el servidor EC2 (a mano).** El `.env` y el `docker-compose.prod.yml` de
`/opt/cyclonet/deploy` no se sincronizan con los repos:

1. Agrega a `/opt/cyclonet/deploy/.env`:
   ```
   ONPREM_LICENSE_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\nMC4CAQAw...\n-----END PRIVATE KEY-----
   ONPREM_INSTALLERS_BUCKET=cyclonet-instaladores
   ONPREM_INSTALLERS_REGION=us-east-1
   ONPREM_INSTALLERS_AWS_ACCESS_KEY_ID=AKIA...
   ONPREM_INSTALLERS_AWS_SECRET_ACCESS_KEY=...
   ONPREM_INSTALLERS_URL_HOURS=24
   ```
   La llave va en **una sola línea**, con `\n` donde van los saltos.
2. En `docker-compose.prod.yml` del servidor, servicio `authoriza-api` →
   `environment:`, agrega las mismas seis variables. La copia local
   `CycloNet/deploy/docker-compose.prod.yml` ya las tiene: copia ese bloque.
   Sin esto el contenedor no las ve, aunque estén en el `.env`.
3. Redespliega Authoriza: `bash scripts/deploy.sh authoriza`.

Sin estas variables, Authoriza sigue funcionando, pero la opción del instalador
responde «Falta ONPREM_INSTALLERS_BUCKET…» y la emisión de licencias «Falta
ONPREM_LICENSE_PRIVATE_KEY…».

---

## Publicar una versión

Con tag (lo normal). El mensaje del tag anotado son las notas que ve el técnico:

```bash
git checkout master && git pull
git tag -a onprem-v1.2.0 -m "Lotes en la venta; corrige el cierre de caja"
git push origin onprem-v1.2.0
```

O a mano: GitHub → Actions → **InOut en sitio: paquete** → *Run workflow* →
versión, refs y notas.

En los dos casos el job espera la aprobación del environment. Luego tarda unos
20–30 minutos y deja un resumen con el SHA-256 y los commits. Si la versión ya
existe en S3, se detiene sin tocar nada: los números de versión no se reutilizan.

## Entregar a un cliente

Authoriza → **Contratos** → ver el contrato (de InOut, **activo**) → botón
**Instalador y licencia**:
- Si el contrato tiene facturas en mora o vencidas, o no está activo, lo dice y
  no da el enlace.
- **Paso 1, Solo el instalador:** eliges la versión (por defecto la última) y
  aparece el enlace del paquete, que vence en `ONPREM_INSTALLERS_URL_HOURS` horas,
  junto con su SHA-256. Al terminar `instalar.sh`, el cliente ve el código de su
  instalación y te lo envía.
- **Paso 2, Emitir licencia:** escribes ese código y hasta cuándo vale la licencia
  (sugiere el fin del último periodo pagado). Se descarga el `.lic`, que solo
  funciona en ese servidor. El contrato recuerda el código para las renovaciones.
- **Cambio de servidor:** si escribes un código distinto, pide confirmarlo. La
  licencia anterior no se puede anular a distancia: sigue funcionando en el
  servidor viejo hasta que venza.
- La entrega queda en la tabla `onprem_installer_downloads`. Las últimas
  entregas se ven en el mismo diálogo.

Para la API (solo `adminAuthoriza`):
- `GET /api/onprem-licenses/installer/:contractId` devuelve el estado, el código autorizado, las versiones y el historial.
- `POST /api/onprem-licenses/installer/:contractId {version?}` devuelve solo el enlace; con `{validUntil, installationCode?, changeInstallation?}` también la licencia.

## Verificar en el sitio

Descarga también el archivo `.firma` (botón «Firma» en Authoriza) y guárdalo junto
al paquete. Si ya hay una instalación (para actualizar), puedes comprobar el
paquete completo antes de descomprimirlo:

```bash
sh scripts/verificar-paquete.sh /media/usb/inout-onprem-1.2.0.tar.gz
```

Al instalar o actualizar con `--archivo`, los scripts verifican `imagenes.firma`
antes de cargar las imágenes. Si la firma no es de CycloNet, o el archivo cambió,
se detienen sin tocar nada. Para esto el servidor necesita **openssl 3**
(Ubuntu 22.04+, Debian 12).

Un paquete armado sin llave, para pruebas, no trae firma. Solo se instala con
`INOUT_PERMITIR_SIN_FIRMA=1 sh scripts/instalar.sh --archivo imagenes.tar`.
