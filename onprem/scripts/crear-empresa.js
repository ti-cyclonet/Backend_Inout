/*
 * Crea la empresa de esta instalación en Authoriza (se ejecuta dentro del
 * contenedor authoriza-api; lo llama scripts/crear-empresa.sh).
 *
 * Usa el mismo flujo del registro de la nube (self-register + verificación),
 * con el paquete INOUT ON-PREMISE (sin facturación), así que el usuario queda
 * con los roles de dueño y administrador de InOut y el contrato activo.
 * La verificación por correo se completa aquí leyendo el código de la base.
 */
const { Client } = require('pg');

const env = process.env;
const API = 'http://localhost:3000/api';

async function api(path, body, internal = false) {
  const headers = { 'Content-Type': 'application/json' };
  if (internal) headers['x-internal-key'] = env.INTERNAL_API_KEY;
  const r = await fetch(API + path, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${text}`);
  return text ? JSON.parse(text) : {};
}

async function main() {
  const email = (env.EMPRESA_EMAIL || '').trim().toLowerCase();
  const password = env.EMPRESA_PASSWORD || '';
  if (!email || !password) throw new Error('Faltan EMPRESA_EMAIL o EMPRESA_PASSWORD');

  const db = new Client({
    host: env.DB_HOST, port: +env.DB_PORT, database: env.DB_NAME,
    user: env.DB_USERNAME, password: env.DB_PASSWORD, ssl: false,
  });
  await db.connect();
  try {
    const pkg = await db.query(`SELECT id FROM "package" WHERE name = 'INOUT ON-PREMISE'`);
    if (!pkg.rows.length) throw new Error('No existe el paquete INOUT ON-PREMISE (¿ONPREM_INOUT_PACKAGE=true en authoriza-api?)');

    const existe = await db.query(`SELECT id FROM "user" WHERE "strUserName" = $1`, [email]);
    if (existe.rows.length) throw new Error(`El correo ${email} ya está registrado en esta instalación`);

    const juridica = (env.EMPRESA_TIPO_PERSONA || 'J') === 'J';
    const principal = {
      email,
      personType: juridica ? 'J' : 'N',
      documentType: env.EMPRESA_TIPO_DOC || (juridica ? 'NIT' : 'CC'),
      documentNumber: env.EMPRESA_DOCUMENTO,
      phone: env.EMPRESA_TELEFONO || undefined,
      ...(juridica
        ? { businessName: env.EMPRESA_NOMBRE, contactName: env.EMPRESA_CONTACTO || env.EMPRESA_NOMBRE, contactEmail: email }
        : { firstName: env.EMPRESA_NOMBRE, firstSurname: env.EMPRESA_APELLIDO || '' }),
    };

    await api('/auth/self-register', {
      packageId: pkg.rows[0].id,
      businessSector: env.EMPRESA_SECTOR || 'general',
      principal,
      // Quien instala acepta las condiciones de la instalación propia en nombre
      // de la empresa (queda registrado como consentimiento "inout-onprem").
      acceptTerms: true,
      acceptHabeasData: true,
      termsVersion: 'inout-onprem',
      habeasDataVersion: 'inout-onprem',
    });

    const code = await db.query(`SELECT "verificationCode" FROM "user" WHERE "strUserName" = $1`, [email]);
    const verificacion = await api('/auth/verify-registration', { email, code: code.rows[0].verificationCode });
    if (!verificacion.contractActivated) throw new Error('El contrato no quedó activo: ' + JSON.stringify(verificacion));

    await api('/auth/internal/set-password', { email, newPassword: password }, true);

    const roles = await db.query(
      `SELECT r."strName" FROM user_roles ur JOIN rol r ON r.id = ur."roleId" JOIN "user" u ON u.id = ur."userId" WHERE u."strUserName" = $1`,
      [email],
    ).catch(() => ({ rows: [] }));
    console.log(`Empresa creada. Usuario: ${email}` + (roles.rows.length ? ` · roles: ${roles.rows.map((r) => r.strName).join(', ')}` : ''));
  } finally {
    await db.end();
  }
}

main().catch((e) => { console.error('ERROR: ' + e.message); process.exit(1); });
