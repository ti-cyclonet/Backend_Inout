#!/usr/bin/env node
/*
 * Emite el archivo de licencia de InOut en sitio para un contrato activo de la
 * nube (lo corre CycloNet, NO el cliente). Requiere una sesión de adminAuthoriza.
 *
 *   ADMIN_TOKEN=<jwt de adminAuthoriza> node scripts/emitir-licencia.js <contractId> <hasta AAAA-MM-DD> [desde AAAA-MM-DD]
 *
 *   --codigo XXXX-XXXX-XXXX-XXXX   código de la instalación (obligatorio la primera vez; el contrato lo recuerda)
 *   --cambiar-servidor             confirma que el código es de otro servidor
 *
 * AUTHORIZA_URL por defecto: https://api.cyclonet.com.co/api/auth
 * Deja el archivo .lic en la carpeta actual.
 */
const fs = require('fs');

const args = process.argv.slice(2);
const i = args.indexOf('--codigo');
const installationCode = i >= 0 ? args.splice(i, 2)[1] : undefined;
const j = args.indexOf('--cambiar-servidor');
const changeInstallation = j >= 0 && args.splice(j, 1).length > 0;
const [contractId, validUntil, validFrom] = args;
const token = process.env.ADMIN_TOKEN;
const base = (process.env.AUTHORIZA_URL || 'https://api.cyclonet.com.co/api/auth').replace(/\/+$/, '');
if (!contractId || !validUntil || !token || (i >= 0 && !installationCode)) {
  console.error('Uso: ADMIN_TOKEN=<jwt> node scripts/emitir-licencia.js <contractId> <hasta AAAA-MM-DD> [desde AAAA-MM-DD] [--codigo XXXX-XXXX-XXXX-XXXX] [--cambiar-servidor]');
  process.exit(1);
}

fetch(`${base}/onprem-licenses`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({ contractId, validUntil, ...(validFrom ? { validFrom } : {}), ...(installationCode ? { installationCode } : {}), ...(changeInstallation ? { changeInstallation } : {}) }),
}).then(async (r) => {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(`ERROR ${r.status}: ${JSON.stringify(body.message || body)}`); process.exit(1); }
  fs.writeFileSync(body.fileName, body.content);
  const l = body.license;
  console.log(`Licencia ${body.fileName} (${l.installationCode}): ${l.customerName} · ${l.packageName} · ${l.businessSector} · ${l.validFrom.slice(0, 10)} → ${l.validUntil.slice(0, 10)}`);
}).catch((e) => { console.error(e.message); process.exit(1); });
