import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { detectExtension, removeLocal, safeFolder, saveLocal } from './local-storage';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('local-storage', () => {
  let dir: string;
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inout-files-'));
    env = { STORAGE_DRIVER: 'local', LOCAL_STORAGE_DIR: dir, FILES_PUBLIC_URL: '/api/inventory/files/' };
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('limpia la carpeta (sin "..", sin raíz, sin caracteres raros)', () => {
    expect(safeFolder('/InOut/materials/')).toBe('InOut/materials');
    expect(safeFolder('../../etc/passwd')).toBe('etc/passwd');
    expect(safeFolder('inout/tenants/a b;c/menu')).toBe('inout/tenants/abc/menu');
  });

  it('detecta el formato por el contenido', () => {
    expect(detectExtension(PNG)).toBe('png');
    expect(detectExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(detectExtension(Buffer.from('%PDF-1.7'))).toBe('pdf');
    expect(detectExtension(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
  });

  it('guarda en disco y devuelve la forma de Cloudinary', async () => {
    const r = await saveLocal(PNG, '/InOut/products', env);
    expect(r.secure_url).toMatch(/^\/api\/inventory\/files\/InOut\/products\/[0-9a-f-]{36}\.png$/);
    expect(r.public_id).toMatch(/^local:InOut\/products\/[0-9a-f-]{36}\.png$/);
    expect(r.bytes).toBe(PNG.length);
    const abs = path.join(dir, r.public_id.slice('local:'.length));
    expect(fs.readFileSync(abs)).toEqual(PNG);

    await removeLocal(r.public_id, env);
    expect(fs.existsSync(abs)).toBe(false);
  });

  it('rechaza formatos no permitidos', async () => {
    await expect(saveLocal(Buffer.from('<html>'), 'x', env)).rejects.toThrow('no permitido');
  });

  it('no borra fuera de la carpeta de archivos', async () => {
    const outside = path.join(dir, '..', `fuera-${Date.now()}.png`);
    fs.writeFileSync(outside, PNG);
    await removeLocal(`local:../${path.basename(outside)}`, env);
    expect(fs.existsSync(outside)).toBe(true);
    fs.unlinkSync(outside);
  });
});
