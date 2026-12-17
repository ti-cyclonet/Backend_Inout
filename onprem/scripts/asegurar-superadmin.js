/*
 * Authoriza siembra un superadministrador de CycloNet (ti.cyclonet@hotmail.com)
 * con una contraseña conocida. En una instalación propia se le pone una
 * contraseña aleatoria (SUPERADMIN_PASSWORD) para que no quede abierta.
 * Se ejecuta dentro del contenedor authoriza-api (lo llama instalar.sh).
 */
const env = process.env;
fetch('http://localhost:3000/api/auth/internal/set-password', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-internal-key': env.INTERNAL_API_KEY },
  body: JSON.stringify({ email: 'ti.cyclonet@hotmail.com', newPassword: env.SUPERADMIN_PASSWORD }),
}).then(async (r) => {
  const t = await r.text();
  // 400 "debe ser diferente": ya tenía esta contraseña (reinstalación)
  if (r.ok || /diferente/i.test(t)) return console.log('Superadministrador asegurado.');
  if (r.status === 404) return console.log('No hay superadministrador sembrado.');
  console.error('No se pudo asegurar el superadministrador: ' + r.status + ' ' + t);
  process.exit(1);
}).catch((e) => { console.error(e.message); process.exit(1); });
