import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { OnpremLicense, normalizeInstallationCode, verifyLicense } from './license-format';
import { ONPREM_LICENSE_PUBLIC_KEY } from './license-public-key';

/**
 * Licencia de InOut en sitio (servidor del cliente, sin depender de internet).
 *
 * - La edición la fija la imagen: el archivo EDITION (lo escribe el Dockerfile
 *   con --build-arg INOUT_EDITION=onprem). No es una variable de entorno para
 *   que no se apague desde el docker-compose.
 * - En edición onprem, el plan (sector, funciones f* y cantidades n*) sale del
 *   archivo de licencia firmado, no de Authoriza. Authoriza local solo atiende
 *   el login, los usuarios y los roles.
 * - Sin licencia válida o vencida: bloqueo total (solo se puede consultar el
 *   estado e instalar una licencia nueva, ver OnpremLicenseGuard).
 * - Cada instalación tiene un código propio (licencia/instalacion.id, se crea la
 *   primera vez). Una licencia emitida para un código solo sirve en ese servidor:
 *   así la licencia de prueba de un cliente no se copia a otro equipo.
 */
export type LicenseCode = 'LICENSE_MISSING' | 'LICENSE_INVALID' | 'LICENSE_EXPIRED' | 'LICENSE_NOT_YET_VALID';

export interface LicenseState {
  valid: boolean;
  installationCode?: string;
  code?: LicenseCode;
  message?: string;
  license?: OnpremLicense;
  daysLeft?: number;
}

export const LICENSE_MESSAGES: Record<LicenseCode, string> = {
  LICENSE_MISSING: 'Esta instalación de InOut no tiene licencia. El administrador debe instalar el archivo de licencia que entrega CycloNet.',
  LICENSE_INVALID: 'La licencia instalada no es válida. El administrador debe instalar el archivo de licencia que entrega CycloNet.',
  LICENSE_EXPIRED: 'La licencia de InOut venció. El administrador debe instalar la licencia renovada que entrega CycloNet.',
  LICENSE_NOT_YET_VALID: 'La licencia instalada aún no está vigente.',
};

const DAY = 24 * 60 * 60 * 1000;

/** Base32 de Crockford (sin I, L, O, U): fácil de dictar por teléfono. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newInstallationCode(bytes = randomBytes(10)): string {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) out += CROCKFORD[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{1,4}/g)!.join('-'); // 16 caracteres: XXXX-XXXX-XXXX-XXXX
}

export class OnpremLicenseStore {
  private cached: { at: number; mtime: number; state: LicenseState } | null = null;
  private code: string | null = null;

  constructor(
    private readonly baseDir = process.cwd(),
    private readonly publicKey = ONPREM_LICENSE_PUBLIC_KEY,
    private readonly clock: () => number = Date.now,
  ) {}

  get editionFile() { return path.join(this.baseDir, 'EDITION'); }
  get licenseDir() { return path.join(this.baseDir, 'licencia'); }
  get licenseFile() { return path.join(this.licenseDir, 'inout.lic'); }
  private get lastSeenFile() { return path.join(this.licenseDir, '.ultimo-uso'); }
  get installationFile() { return path.join(this.licenseDir, 'instalacion.id'); }

  /** Código de esta instalación; se crea la primera vez y vive con la licencia (volumen y respaldos). */
  installationCode(): string {
    if (this.code) return this.code;
    try {
      const saved = fs.readFileSync(this.installationFile, 'utf8').trim();
      if (normalizeInstallationCode(saved).length === 16) return (this.code = saved);
    } catch { /* aún no existe */ }
    const created = newInstallationCode();
    try {
      fs.mkdirSync(this.licenseDir, { recursive: true });
      fs.writeFileSync(this.installationFile, created + '\n', { flag: 'wx' });
      return (this.code = created);
    } catch {
      // Otro proceso lo creó al mismo tiempo: vale el que quedó en el archivo
      const saved = fs.readFileSync(this.installationFile, 'utf8').trim();
      return (this.code = saved || created);
    }
  }

  isOnprem(): boolean {
    try {
      return fs.readFileSync(this.editionFile, 'utf8').trim().toLowerCase() === 'onprem';
    } catch {
      return false;
    }
  }

  /**
   * Hora efectiva: la mayor entre el reloj del servidor y la última vista, para
   * que atrasar la hora del servidor no extienda la vigencia.
   */
  private now(): number {
    const real = this.clock();
    let last = 0;
    try { last = Date.parse(fs.readFileSync(this.lastSeenFile, 'utf8').trim()) || 0; } catch { /* sin registro */ }
    const now = Math.max(real, last);
    if (real > last + 60_000) {
      try { fs.mkdirSync(this.licenseDir, { recursive: true }); fs.writeFileSync(this.lastSeenFile, new Date(real).toISOString()); } catch { /* solo lectura */ }
    }
    return now;
  }

  evaluate(license: OnpremLicense): LicenseState {
    if (license.installationCode) {
      const mine = this.installationCode();
      if (normalizeInstallationCode(license.installationCode) !== normalizeInstallationCode(mine)) {
        return {
          valid: false,
          code: 'LICENSE_INVALID',
          message: `Esta licencia se emitió para otra instalación (${license.installationCode}); el código de este servidor es ${mine}. Pide a CycloNet una licencia para este código.`,
          license,
        };
      }
    }
    const now = this.now();
    if (Date.parse(license.validFrom) > now) return { valid: false, code: 'LICENSE_NOT_YET_VALID', message: LICENSE_MESSAGES.LICENSE_NOT_YET_VALID, license };
    const until = Date.parse(license.validUntil);
    if (!(until > now)) return { valid: false, code: 'LICENSE_EXPIRED', message: LICENSE_MESSAGES.LICENSE_EXPIRED, license, daysLeft: 0 };
    return { valid: true, license, daysLeft: Math.ceil((until - now) / DAY) };
  }

  /** Estado actual (relee el archivo si cambió; como máximo cada 30 s). */
  state(): LicenseState {
    let mtime = 0;
    try { mtime = fs.statSync(this.licenseFile).mtimeMs; } catch { /* no hay archivo */ }
    if (this.cached && this.cached.mtime === mtime && this.clock() - this.cached.at < 30_000) return this.cached.state;

    let state: LicenseState;
    if (!mtime) {
      state = { valid: false, code: 'LICENSE_MISSING', message: LICENSE_MESSAGES.LICENSE_MISSING };
    } else {
      try {
        state = this.evaluate(verifyLicense(fs.readFileSync(this.licenseFile, 'utf8'), this.publicKey));
      } catch (e) {
        state = { valid: false, code: 'LICENSE_INVALID', message: `${LICENSE_MESSAGES.LICENSE_INVALID} (${(e as Error).message})` };
      }
    }
    state = { ...state, installationCode: this.installationCode() };
    this.cached = { at: this.clock(), mtime, state };
    return state;
  }

  /** Valida e instala una licencia nueva; lanza Error con el motivo si no sirve. */
  install(text: string): LicenseState {
    const license = verifyLicense(text, this.publicKey);
    const state = this.evaluate(license);
    if (!state.valid) throw new Error(state.message);
    fs.mkdirSync(this.licenseDir, { recursive: true });
    const tmp = `${this.licenseFile}.tmp`;
    fs.writeFileSync(tmp, text.trim() + '\n');
    fs.renameSync(tmp, this.licenseFile);
    this.cached = null;
    return this.state();
  }
}

export const onpremLicense = new OnpremLicenseStore();
