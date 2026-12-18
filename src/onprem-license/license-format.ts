import { createPrivateKey, createPublicKey, sign, verify } from 'crypto';

/**
 * Formato del archivo de licencia de InOut en sitio (.lic):
 *
 *   -----BEGIN INOUT LICENSE-----
 *   <payload en base64url>.<firma Ed25519 del payload en base64url>
 *   -----END INOUT LICENSE-----
 *
 * La emite Authoriza en la nube (con la clave privada, que nunca sale de la
 * nube) a partir de un contrato de InOut. El servidor del cliente solo tiene la
 * clave pública: puede leerla y verificarla, pero no fabricar ni editar una.
 * Authoriza tiene una copia de este archivo (src/onprem-licenses): mantenerlas iguales.
 */
export const LICENSE_HEADER = '-----BEGIN INOUT LICENSE-----';
export const LICENSE_FOOTER = '-----END INOUT LICENSE-----';

export interface LicenseLimit {
  variableName: string;
  displayName?: string;
  maxValue: number;
  /** 'quantity' (n*) o 'feature' (f*, 1 = incluida). */
  limitType?: string;
}

export interface OnpremLicense {
  v: 1;
  licenseId: string;
  issuedAt: string;
  validFrom: string;
  validUntil: string;
  contractId: string;
  contractCode: string;
  tenantId: string;
  customerName: string;
  packageName: string;
  /** Vacío = el sector lo elige el cliente al registrar su empresa (licencias de prueba). */
  businessSector: string;
  limits: LicenseLimit[];
  /**
   * Código de la instalación para la que se emitió (lo muestra la pantalla
   * Licencia). Si viene, la licencia solo sirve en ese servidor.
   */
  installationCode?: string;
  /** Licencia de prueba (30 días, una por cliente). */
  trial?: boolean;
}

/** Código de instalación comparable: mayúsculas, sin guiones, O→0 e I/L→1. */
export function normalizeInstallationCode(code: string): string {
  return String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

const b64u = (buf: Buffer) => buf.toString('base64url');

export function signLicense(payload: OnpremLicense, privateKeyPem: string): string {
  const body = b64u(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signature = sign(null, Buffer.from(body, 'utf8'), createPrivateKey(privateKeyPem));
  return `${LICENSE_HEADER}\n${body}.${b64u(signature)}\n${LICENSE_FOOTER}\n`;
}

/** Verifica la firma y devuelve el contenido; lanza Error si no es válida. */
export function verifyLicense(text: string, publicKeyPem: string): OnpremLicense {
  const inner = String(text || '')
    .replace(LICENSE_HEADER, '')
    .replace(LICENSE_FOOTER, '')
    .replace(/\s+/g, '');
  const [body, signature, extra] = inner.split('.');
  if (!body || !signature || extra !== undefined) throw new Error('El archivo no es una licencia de InOut.');
  const ok = verify(null, Buffer.from(body, 'utf8'), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64url'));
  if (!ok) throw new Error('La firma de la licencia no es válida (el archivo fue modificado o no lo emitió CycloNet).');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as OnpremLicense;
  if (payload?.v !== 1 || !payload.validUntil || !Array.isArray(payload.limits)) throw new Error('Versión de licencia no soportada.');
  return payload;
}
