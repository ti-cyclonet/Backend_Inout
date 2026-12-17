/**
 * Clave pública (Ed25519) con la que InOut en sitio verifica las licencias.
 * La privada la tiene solo Authoriza en la nube (ONPREM_LICENSE_PRIVATE_KEY).
 * Cambiarla invalida todas las licencias emitidas.
 */
export const ONPREM_LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAbOH89Drcmh4bjq5FYh5niVUfbtW973lMtWbTsiNaqag=
-----END PUBLIC KEY-----
`;
