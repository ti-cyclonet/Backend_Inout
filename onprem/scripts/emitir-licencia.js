#!/usr/bin/env node
/*
 * Emite el archivo de licencia de InOut en sitio para un contrato activo de la
 * nube (lo corre CycloNet, NO el cliente). Requiere una sesión de adminAuthoriza.
 *
 *   ADMIN_TOKEN=<jwt de adminAuthoriza> node scripts/emitir-licencia.js <contractId> <hasta AAAA-MM-DD> [desde AAAA-MM-DD]
 *
 * AUTHORIZA_URL por defecto: https://api.cyclonet.com.co/api/auth
 * Deja el archivo .lic en la carpeta actual.
 */
const fs = require('fs');

const [contractId, validUntil, validFrom] = process.argv.slice(2);
const token = process.env.ADMIN_TOKEN;
const base = (process.env.AUTHORIZA_URL || 'https://api.cyclonet.com.co/api/auth').replace(/\/+$/, '');
if (!contractId || !validUntil || !token) {
  console.error('Uso: ADMIN_TOKEN=<jwt> node scripts/emitir-licencia.js <contractId> <hasta AAAA-MM-DD> [desde AAAA-MM-DD]');
  process.exit(1);
}

fetch(`${base}/onprem-licenses`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({ contractId, validUntil, ...(validFrom ? { validFrom } : {}) }),
}).then(async (r) => {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(`ERROR ${r.status}: ${JSON.stringify(body.message || body)}`); process.exit(1); }
  fs.writeFileSync(body.fileName, body.content);
  const l = body.license;
  console.log(`Licencia ${body.fileName}: ${l.customerName} · ${l.packageName} · ${l.businessSector} · ${l.validFrom.slice(0, 10)} → ${l.validUntil.slice(0, 10)}`);
}).catch((e) => { console.error(e.message); process.exit(1); });
