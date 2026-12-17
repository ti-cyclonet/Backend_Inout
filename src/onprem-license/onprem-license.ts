import * as fs from 'fs';
import * as path from 'path';
import { OnpremLicense, verifyLicense } from './license-format';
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
 */
export type LicenseCode = 'LICENSE_MISSING' | 'LICENSE_INVALID' | 'LICENSE_EXPIRED' | 'LICENSE_NOT_YET_VALID';

export interface LicenseState {
  valid: boolean;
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

export class OnpremLicenseStore {
  private cached: { at: number; mtime: number; state: LicenseState } | null = null;

  constructor(
    private readonly baseDir = process.cwd(),
    private readonly publicKey = ONPREM_LICENSE_PUBLIC_KEY,
    private readonly clock: () => number = Date.now,
  ) {}

  get editionFile() { return path.join(this.baseDir, 'EDITION'); }
  get licenseDir() { return path.join(this.baseDir, 'licencia'); }
  get licenseFile() { return path.join(this.licenseDir, 'inout.lic'); }
  private get lastSeenFile() { return path.join(this.licenseDir, '.ultimo-uso'); }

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
