/*
 * Asigna una contraseña nueva a un usuario (cuando no hay correo configurado
 * para "olvidé mi contraseña"). Se ejecuta dentro de authoriza-api.
 */
const env = process.env;
fetch('http://localhost:3000/api/auth/internal/set-password', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-internal-key': env.INTERNAL_API_KEY },
  body: JSON.stringify({ email: (env.USUARIO_EMAIL || '').trim(), newPassword: env.USUARIO_PASSWORD }),
}).then(async (r) => {
  const t = await r.text();
  if (!r.ok) { console.error('ERROR ' + r.status + ': ' + t); process.exit(1); }
  console.log('Contraseña actualizada para ' + env.USUARIO_EMAIL);
}).catch((e) => { console.error(e.message); process.exit(1); });
