/*
 * Crea la empresa de esta instalación en Authoriza (se ejecuta dentro del
 * contenedor authoriza-api; lo llama scripts/crear-empresa.sh).
 *
 * Usa el mismo flujo del registro de la nube (self-register + verificación),
 * con el paquete INOUT ON-PREMISE (sin facturación), así que el usuario queda
 * con los roles de dueño y administrador de InOut y el contrato activo.
 * La verificación por correo se completa aquí leyendo el código de la base, y
 * es el último paso: hasta ahí la cuenta no sirve para entrar.
 *
 * EMPRESA_ACCION=revisar solo comprueba que el correo y el documento estén
 * libres (no escribe nada). Si un intento anterior quedó a medias, "crear" lo
 * completa con los datos nuevos en vez de rechazarlo por repetido.
 */
const { Client } = require('pg');
const bcrypt = require('bcrypt');

const env = process.env;
const API = 'http://localhost:3000/api';
const PAQUETE = 'INOUT ON-PREMISE';
const CLAVE_TEMPORAL = '1234567890'; // la que pone self-register

class Aviso extends Error {}

async function api(path, body, internal = false) {
  const headers = { 'Content-Type': 'application/json' };
  if (internal) headers['x-internal-key'] = env.INTERNAL_API_KEY;
  const r = await fetch(API + path, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) {
    let detalle = text;
    try { detalle = [].concat(JSON.parse(text).message).join('; '); } catch { /* no era JSON */ }
    throw new Error(detalle || `${path}: ${r.status}`);
  }
  return text ? JSON.parse(text) : {};
}

function leerDatos() {
  const juridica = (env.EMPRESA_TIPO_PERSONA || 'J').toUpperCase() === 'J';
  const d = {
    juridica,
    email: (env.EMPRESA_EMAIL || '').trim().toLowerCase(),
    password: env.EMPRESA_PASSWORD || '',
    nombre: (env.EMPRESA_NOMBRE || '').trim(),
    apellido: (env.EMPRESA_APELLIDO || '').trim(),
    contacto: (env.EMPRESA_CONTACTO || env.EMPRESA_NOMBRE || '').trim(),
    tipoDoc: (env.EMPRESA_TIPO_DOC || (juridica ? 'NIT' : 'CC')).trim().toUpperCase(),
    documento: (env.EMPRESA_DOCUMENTO || '').trim(),
    telefono: (env.EMPRESA_TELEFONO || '').trim(),
    sector: env.EMPRESA_SECTOR || 'general',
  };
  const faltan = ['email', 'password', 'nombre', 'documento', ...(juridica ? [] : ['apellido'])].filter((k) => !d[k]);
  if (faltan.length) throw new Aviso(`Faltan datos: ${faltan.join(', ')}`);
  if (d.password.length < 8) throw new Aviso('La contraseña debe tener al menos 8 caracteres.');
  if (d.password === CLAVE_TEMPORAL) throw new Aviso(`${CLAVE_TEMPORAL} es la contraseña temporal del sistema: elige otra.`);
  return d;
}

/** Cuentas con ese correo o documento, y si su registro de empresa quedó a medias. */
async function buscarCuentas(db, d) {
  const { rows } = await db.query(
    `SELECT u.id, u."strUserName" AS email, u."strPassword" AS clave, u."isVerified" AS verificado,
            u."mustChangePassword" AS temporal, b.id AS "basicDataId",
            b.document_number = $2 AND (t.document_type = $3 OR t.id IS NULL) AS "mismoDocumento",
            (SELECT c.id FROM contract c JOIN "package" p ON p.id = c."packageId"
              WHERE c."userId" = u.id AND p.name = $4 AND c."deletedAt" IS NULL LIMIT 1) AS "contractId"
       FROM "user" u
       LEFT JOIN basic_data b ON b.id = u."basicDataId"
       LEFT JOIN document_types t ON t.id = b.document_type_id
      WHERE LOWER(u."strUserName") = $1
         OR (b.document_number = $2 AND (t.document_type = $3 OR t.id IS NULL))`,
    [d.email, d.documento, d.tipoDoc, PAQUETE],
  );
  for (const c of rows) {
    // A medias: sin verificar, o verificada pero todavía con la contraseña temporal
    // (así las dejaba la versión 1.1.0 y anteriores cuando fallaba el último paso).
    c.aMedias = !!c.contractId && !!c.basicDataId
      && (!c.verificado || (c.temporal && await bcrypt.compare(CLAVE_TEMPORAL, c.clave || '')));
  }
  return rows;
}

/** Devuelve el registro a medias por completar, o null si es una empresa nueva. */
async function revisar(db, d) {
  const tipo = await db.query('SELECT id FROM document_types WHERE document_type = $1', [d.tipoDoc]);
  if (!tipo.rows.length) throw new Aviso(`Tipo de documento no reconocido: ${d.tipoDoc}`);
  d.tipoDocId = tipo.rows[0].id;

  const cuentas = await buscarCuentas(db, d);
  const completa = cuentas.find((c) => !c.aMedias);
  if (completa) {
    throw new Aviso(completa.email.toLowerCase() === d.email
      ? `El correo ${d.email} ya está registrado en esta instalación. Usa otro, o entra con él (si olvidaste la contraseña: sh scripts/cambiar-clave.sh ${d.email}).`
      : `El documento ${d.tipoDoc} ${d.documento} ya está registrado con el correo ${completa.email}.`);
  }
  if (cuentas.length > 1) {
    throw new Aviso(`El correo y el documento son de dos registros distintos que quedaron a medias (${cuentas.map((c) => c.email).join(' y ')}). Usa el correo y el documento del mismo registro.`);
  }
  return cuentas[0] || null;
}

/** Reemplaza los datos del registro a medias por los nuevos. Todo o nada. */
async function corregirDatos(db, cuenta, d) {
  await db.query('BEGIN');
  try {
    await db.query('UPDATE "user" SET "strUserName" = $2, "dtmLatestUpdateDate" = now() WHERE id = $1', [cuenta.id, d.email]);
    await db.query('UPDATE user_consents SET email = $2 WHERE "userId" = $1', [cuenta.id, d.email]);
    await db.query('UPDATE basic_data SET "strPersonType" = $2, document_type_id = $3, document_number = $4 WHERE id = $1',
      [cuenta.basicDataId, d.juridica ? 'J' : 'N', d.tipoDocId, d.documento]);
    await db.query('DELETE FROM natural_person_data WHERE "basicDataId" = $1', [cuenta.basicDataId]);
    await db.query('DELETE FROM legal_entity_data WHERE "basicDataId" = $1', [cuenta.basicDataId]);
    if (d.juridica) {
      await db.query('INSERT INTO legal_entity_data ("businessName", "contactName", "contactEmail", "contactPhone", "basicDataId") VALUES ($1, $2, $3, $4, $5)',
        [d.nombre, d.contacto, d.email, d.telefono, cuenta.basicDataId]);
    } else {
      await db.query('INSERT INTO natural_person_data ("firstName", "firstSurname", phone, "basicDataId") VALUES ($1, $2, $3, $4)',
        [d.nombre, d.apellido, d.telefono || null, cuenta.basicDataId]);
    }
    await db.query('UPDATE contract SET "businessSector" = $2 WHERE id = $1', [cuenta.contractId, d.sector]);
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
}

async function registrar(db, d) {
  const pkg = await db.query('SELECT id FROM "package" WHERE name = $1', [PAQUETE]);
  if (!pkg.rows.length) throw new Error(`No existe el paquete ${PAQUETE} (¿ONPREM_INOUT_PACKAGE=true en authoriza-api?)`);
  await api('/auth/self-register', {
    packageId: pkg.rows[0].id,
    businessSector: d.sector,
    principal: {
      email: d.email,
      personType: d.juridica ? 'J' : 'N',
      documentType: d.tipoDoc,
      documentNumber: d.documento,
      phone: d.telefono || undefined,
      ...(d.juridica
        ? { businessName: d.nombre, contactName: d.contacto, contactEmail: d.email }
        : { firstName: d.nombre, firstSurname: d.apellido }),
    },
    // Quien instala acepta las condiciones de la instalación propia en nombre
    // de la empresa (queda registrado como consentimiento "inout-onprem").
    acceptTerms: true,
    acceptHabeasData: true,
    termsVersion: 'inout-onprem',
    habeasDataVersion: 'inout-onprem',
  });
}

/** Contraseña y, de último, la verificación que activa la cuenta y el contrato. */
async function activar(db, d) {
  const leer = async () => (await db.query(
    'SELECT id, "strPassword" AS clave, "isVerified" AS verificado, "verificationCode" AS codigo FROM "user" WHERE "strUserName" = $1', [d.email])).rows[0];
  const u = await leer();
  // Si un intento anterior alcanzó a guardar esta misma contraseña, no se repite
  if (!(await bcrypt.compare(d.password, u.clave || ''))) {
    await api('/auth/internal/set-password', { email: d.email, newPassword: d.password }, true);
  }
  if (!u.verificado) {
    // El código vence a las 24 horas: se renueva por si el intento es de otro día
    await db.query(`UPDATE "user" SET "verificationExpires" = now() + interval '2 days' WHERE id = $1`, [u.id]);
    const r = await api('/auth/verify-registration', { email: d.email, code: u.codigo });
    if (!r.contractActivated) throw new Error('El contrato no quedó activo: ' + JSON.stringify(r));
  }
}

async function main() {
  const d = leerDatos();
  const db = new Client({
    host: env.DB_HOST, port: +env.DB_PORT, database: env.DB_NAME,
    user: env.DB_USERNAME, password: env.DB_PASSWORD, ssl: false,
  });
  await db.connect();
  try {
    const pendiente = await revisar(db, d);
    if (env.EMPRESA_ACCION === 'revisar') {
      if (pendiente) console.log(`El registro de ${pendiente.email} quedó a medias: se completará con estos datos.`);
      return;
    }
    if (pendiente) await corregirDatos(db, pendiente, d);
    else await registrar(db, d);
    try {
      await activar(db, d);
    } catch (e) {
      throw new Error(`${e.message}\nEl registro quedó a medias. Vuelve a ejecutar el comando con el mismo correo o documento y se completa.`);
    }

    const roles = await db.query(
      `SELECT r."strName" FROM user_roles ur JOIN rol r ON r.id = ur."roleId" JOIN "user" u ON u.id = ur."userId" WHERE u."strUserName" = $1`,
      [d.email],
    ).catch(() => ({ rows: [] }));
    console.log(`Empresa creada. Usuario: ${d.email}` + (roles.rows.length ? ` · roles: ${roles.rows.map((r) => r.strName).join(', ')}` : ''));
  } finally {
    await db.end();
  }
}

main().catch((e) => { console.error((e instanceof Aviso ? 'AVISO: ' : 'ERROR: ') + e.message); process.exit(1); });
