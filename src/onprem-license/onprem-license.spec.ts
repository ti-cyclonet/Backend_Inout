import { generateKeyPairSync } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OnpremLicense, normalizeInstallationCode, signLicense, verifyLicense } from './license-format';
import { OnpremLicenseStore, newInstallationCode } from './onprem-license';
import { limitsFromLicense } from './license-limits';
import { ONPREM_LICENSE_PUBLIC_KEY } from './license-public-key';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const DAY = 86400000;
const T0 = Date.parse('2027-01-10T12:00:00Z');

function lic(over: Partial<OnpremLicense> = {}): OnpremLicense {
  return {
    v: 1, licenseId: 'L1', issuedAt: new Date(T0).toISOString(),
    validFrom: new Date(T0 - DAY).toISOString(), validUntil: new Date(T0 + 30 * DAY).toISOString(),
    contractId: 'C1', contractCode: 'CT-1', tenantId: 'T1', customerName: 'Panadería',
    packageName: 'INOUT EN SITIO', businessSector: 'restaurant',
    limits: [
      { variableName: 'fLotes', maxValue: 0, limitType: 'feature' },
      { variableName: 'fCaja', maxValue: 1, limitType: 'feature' },
      { variableName: 'nProductos', maxValue: 500, limitType: 'quantity' },
      { variableName: 'nDiasUso', maxValue: 30, limitType: 'quantity' },
    ],
    ...over,
  };
}

describe('licencia en sitio', () => {
  let dir: string;
  let now: number;
  const store = () => new OnpremLicenseStore(dir, PUB, () => now);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inout-lic-'));
    now = T0;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('verifica la firma y rechaza un archivo editado o de otra clave', () => {
    const text = signLicense(lic(), PRIV);
    expect(verifyLicense(text, PUB).customerName).toBe('Panadería');

    const [, body] = text.split('\n');
    const payload = JSON.parse(Buffer.from(body.split('.')[0], 'base64url').toString());
    payload.validUntil = '2099-01-01T00:00:00Z';
    const forged = text.replace(body.split('.')[0], Buffer.from(JSON.stringify(payload)).toString('base64url'));
    expect(() => verifyLicense(forged, PUB)).toThrow('firma');
    expect(() => verifyLicense(text, ONPREM_LICENSE_PUBLIC_KEY)).toThrow('firma');
    expect(() => verifyLicense('hola', PUB)).toThrow();
  });

  it('solo es onprem si la imagen lo dice (archivo EDITION)', () => {
    expect(store().isOnprem()).toBe(false);
    fs.writeFileSync(path.join(dir, 'EDITION'), 'onprem\n');
    expect(store().isOnprem()).toBe(true);
  });

  it('sin archivo: LICENSE_MISSING; instalada: válida con días restantes', () => {
    const s = store();
    expect(s.state().code).toBe('LICENSE_MISSING');
    const st = s.install(signLicense(lic(), PRIV));
    expect(st.valid).toBe(true);
    expect(st.daysLeft).toBe(30);
    expect(fs.existsSync(s.licenseFile)).toBe(true);
  });

  it('no instala una licencia vencida, inválida o futura', () => {
    const s = store();
    expect(() => s.install(signLicense(lic({ validUntil: new Date(T0 - 1).toISOString() }), PRIV))).toThrow('venció');
    expect(() => s.install(signLicense(lic({ validFrom: new Date(T0 + DAY).toISOString() }), PRIV))).toThrow('aún no');
    expect(() => s.install('basura')).toThrow();
    expect(s.state().code).toBe('LICENSE_MISSING');
  });

  it('vence con el tiempo y atrasar el reloj no la revive', () => {
    const s = store();
    s.install(signLicense(lic(), PRIV));
    now = T0 + 31 * DAY;
    expect(new OnpremLicenseStore(dir, PUB, () => now).state().code).toBe('LICENSE_EXPIRED');
    now = T0; // alguien atrasa la hora del servidor
    expect(new OnpremLicenseStore(dir, PUB, () => now).state().code).toBe('LICENSE_EXPIRED');
  });

  it('un archivo manipulado en disco queda LICENSE_INVALID', () => {
    const s = store();
    s.install(signLicense(lic(), PRIV));
    fs.writeFileSync(s.licenseFile, fs.readFileSync(s.licenseFile, 'utf8').replace(/\.(.)/, '.x$1'));
    expect(new OnpremLicenseStore(dir, PUB, () => now).state().code).toBe('LICENSE_INVALID');
  });

  it('el plan sale de la licencia: sector, f*, n*, sin prueba ni facturación', () => {
    const r: any = limitsFromLicense(lic(), { contractId: 'local-1', startDate: '2027-01-01', packageName: 'INOUT ON-PREMISE', isBillable: true, endDate: '2027-02-01', limits: [{ variableName: 'fLotes', maxValue: 1 }] } as any);
    expect(r.contractId).toBe('local-1');
    expect(r.packageName).toBe('INOUT EN SITIO');
    expect(r.businessSector).toBe('restaurant');
    expect(r.isBillable).toBe(false);
    expect(r.endDate).toBeNull();
    expect(r.limits.map((l: any) => `${l.variableName}=${l.maxValue}`)).toEqual(['fLotes=0', 'fCaja=1', 'nProductos=500']);
    expect(r.limits[0].limitType).toBe('feature');
  });
  it('cada instalación tiene su código, estable y fácil de dictar', () => {
    const code = store().installationCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(new OnpremLicenseStore(dir, PUB, () => now).installationCode()).toBe(code); // se guarda en licencia/
    expect(newInstallationCode()).not.toBe(code);
    expect(normalizeInstallationCode('abco-1il0')).toBe(normalizeInstallationCode('ABC0-1110'));
    expect(store().state().installationCode).toBe(code); // también sin licencia
  });

  it('una licencia para otra instalación no se instala ni sirve; la de este código sí', () => {
    const s = store();
    const mine = s.installationCode();
    const other = newInstallationCode();
    expect(() => s.install(signLicense(lic({ installationCode: other, trial: true }), PRIV))).toThrow('otra instalación');
    expect(s.state().code).toBe('LICENSE_MISSING');

    const ok = s.install(signLicense(lic({ installationCode: mine.toLowerCase().replace(/-/g, ''), trial: true }), PRIV));
    expect(ok.valid).toBe(true);
    expect(ok.license!.trial).toBe(true);

    // Copiada a otro servidor (otro código): bloqueada
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inout-lic-'));
    fs.mkdirSync(path.join(otherDir, 'licencia'));
    fs.copyFileSync(s.licenseFile, path.join(otherDir, 'licencia', 'inout.lic'));
    const copied = new OnpremLicenseStore(otherDir, PUB, () => now).state();
    expect(copied.valid).toBe(false);
    expect(copied.message).toContain('otra instalación');
    fs.rmSync(otherDir, { recursive: true, force: true });
  });

  it('sin sector en la licencia (prueba), vale el que eligió el cliente', () => {
    const base = { contractId: 'local-1', businessSector: 'fashion', limits: [] } as any;
    expect((limitsFromLicense(lic({ businessSector: '' }), base) as any).businessSector).toBe('fashion');
    expect((limitsFromLicense(lic({ businessSector: '' }), null) as any).businessSector).toBe('general');
    expect((limitsFromLicense(lic(), base) as any).businessSector).toBe('restaurant');
    // Prueba sin límites: todas las funciones incluidas y sin topes
    expect((limitsFromLicense(lic({ businessSector: '', limits: [] }), base) as any).limits).toEqual([]);
  });
});
