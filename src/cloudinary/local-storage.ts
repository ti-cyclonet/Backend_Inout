import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

/**
 * Almacenamiento de imágenes en disco para instalaciones on-premise
 * (STORAGE_DRIVER=local). Devuelve la misma forma que usa el código con
 * Cloudinary (`secure_url`, `public_id`, `bytes`) para no tocar a los llamadores.
 *
 * - Los archivos quedan en LOCAL_STORAGE_DIR (por defecto ./storage).
 * - Se sirven en /api/files/<ruta> (ver main.ts); FILES_PUBLIC_URL define la URL
 *   que se guarda en la base (por defecto /api/inventory/files, la ruta pública
 *   detrás del nginx del paquete on-premise).
 * - El public_id lleva el prefijo "local:" para distinguirlo de los de Cloudinary.
 */
export const LOCAL_PUBLIC_ID_PREFIX = 'local:';

export function isLocalStorage(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.STORAGE_DRIVER || '').toLowerCase() === 'local';
}

export function localStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.LOCAL_STORAGE_DIR || path.join(process.cwd(), 'storage'));
}

export function filesPublicUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.FILES_PUBLIC_URL || '/api/inventory/files').replace(/\/+$/, '');
}

/** Carpeta segura: solo letras, números, guiones y "/"; sin "..", sin raíz. */
export function safeFolder(folder: string): string {
  return (folder || '')
    .split('/')
    .map((p) => p.trim().replace(/[^a-zA-Z0-9_-]/g, ''))
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/');
}

const MAGIC: Array<[string, (b: Buffer) => boolean]> = [
  ['png', (b) => b.length > 3 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['jpg', (b) => b.length > 2 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['gif', (b) => b.length > 3 && b.toString('ascii', 0, 4) === 'GIF8'],
  ['webp', (b) => b.length > 11 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'],
  ['pdf', (b) => b.length > 3 && b.toString('ascii', 0, 4) === '%PDF'],
];

/** Extensión según el contenido; null si no es un formato permitido. */
export function detectExtension(buffer: Buffer): string | null {
  for (const [ext, test] of MAGIC) if (test(buffer)) return ext;
  return null;
}

export const ALLOWED_EXTENSIONS = MAGIC.map(([ext]) => ext);

export interface LocalUploadResult {
  secure_url: string;
  url: string;
  public_id: string;
  bytes: number;
  format: string;
}

export async function saveLocal(buffer: Buffer, folder: string, env: NodeJS.ProcessEnv = process.env): Promise<LocalUploadResult> {
  const ext = detectExtension(buffer);
  if (!ext) throw new Error('Formato de archivo no permitido (se aceptan PNG, JPG, GIF, WEBP y PDF).');
  const rel = path.posix.join(safeFolder(folder) || 'misc', `${randomUUID()}.${ext}`);
  const abs = path.join(localStorageDir(env), ...rel.split('/'));
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await fs.promises.writeFile(abs, buffer);
  const url = `${filesPublicUrl(env)}/${rel}`;
  return { secure_url: url, url, public_id: `${LOCAL_PUBLIC_ID_PREFIX}${rel}`, bytes: buffer.length, format: ext };
}

export async function removeLocal(publicId: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const rel = safeFolder(publicId.slice(LOCAL_PUBLIC_ID_PREFIX.length).replace(/\.[a-z0-9]+$/i, ''));
  const ext = /\.([a-z0-9]+)$/i.exec(publicId)?.[1]?.toLowerCase();
  if (!rel || !ext || !ALLOWED_EXTENSIONS.includes(ext)) return;
  const abs = path.join(localStorageDir(env), ...`${rel}.${ext}`.split('/'));
  if (!abs.startsWith(localStorageDir(env) + path.sep)) return;
  await fs.promises.unlink(abs).catch(() => undefined);
}
