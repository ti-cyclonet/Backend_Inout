import { BadRequestException } from '@nestjs/common';

/**
 * Colecciones por temporada (ej. "Otoño 2026"): agrupan productos que solo se
 * venden en la tienda en línea entre su fecha de inicio y la de cierre. Antes
 * de empezar se anuncian como "Próximamente"; al cerrar, sus productos dejan
 * de mostrarse solos (siguen en el inventario y se pueden vender en caja).
 */
export type CollectionStatus = 'UPCOMING' | 'ACTIVE' | 'ENDED';

export interface CollectionDates {
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  createdAt?: Date | string | null;
}

export const COLLECTION_LIMITS = { name: 80, description: 300, products: 500 };

/** Días en que una colección que empezó se anuncia como "Nueva". */
export const NEW_COLLECTION_DAYS = 30;

const time = (d: Date | string | null | undefined): number | null => {
  if (d === null || d === undefined || d === '') return null;
  const t = new Date(d).getTime();
  return Number.isFinite(t) ? t : null;
};

export function collectionStatus(c: CollectionDates, now: Date = new Date()): CollectionStatus {
  const start = time(c.startsAt);
  const end = time(c.endsAt);
  const n = now.getTime();
  if (start !== null && start > n) return 'UPCOMING';
  if (end !== null && end <= n) return 'ENDED';
  return 'ACTIVE';
}

/** Activa y empezó hace menos de NEW_COLLECTION_DAYS (sin inicio: desde que se creó). */
export function isNewCollection(c: CollectionDates, now: Date = new Date()): boolean {
  if (collectionStatus(c, now) !== 'ACTIVE') return false;
  const since = time(c.startsAt) ?? time(c.createdAt ?? null);
  return since !== null && now.getTime() - since < NEW_COLLECTION_DAYS * 86_400_000;
}

export interface CollectionInput {
  name?: unknown;
  description?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  showBanner?: unknown;
}

export interface CleanCollection {
  name: string;
  description: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  showBanner: boolean;
}

function parseDate(v: unknown, label: string): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(String(v));
  if (!Number.isFinite(d.getTime())) throw new BadRequestException(`La fecha de ${label} no es válida.`);
  return d;
}

/** Valida y limpia lo que llega del formulario (crear o editar). */
export function cleanCollection(input: CollectionInput): CleanCollection {
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2) throw new BadRequestException('Escribe el nombre de la colección.');
  if (name.length > COLLECTION_LIMITS.name) {
    throw new BadRequestException(`El nombre de la colección admite hasta ${COLLECTION_LIMITS.name} caracteres.`);
  }
  const rawDesc = typeof input.description === 'string' ? input.description.trim() : '';
  if (rawDesc.length > COLLECTION_LIMITS.description) {
    throw new BadRequestException(`La descripción admite hasta ${COLLECTION_LIMITS.description} caracteres.`);
  }
  const startsAt = parseDate(input.startsAt, 'inicio');
  const endsAt = parseDate(input.endsAt, 'cierre');
  if (startsAt && endsAt && endsAt.getTime() <= startsAt.getTime()) {
    throw new BadRequestException('La fecha de cierre debe ser posterior a la de inicio.');
  }
  return { name, description: rawDesc || null, startsAt, endsAt, showBanner: input.showBanner !== false };
}

/** Ids de producto válidos y sin repetir (para asignar productos a la colección). */
export function cleanProductIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) throw new BadRequestException('Envía la lista de productos.');
  const clean = [...new Set(ids.filter((x) => typeof x === 'string' && /^[0-9a-fA-F-]{8,64}$/.test(x)))] as string[];
  if (clean.length > COLLECTION_LIMITS.products) {
    throw new BadRequestException(`Una colección admite hasta ${COLLECTION_LIMITS.products} productos.`);
  }
  return clean;
}

const DATE_FMT = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });

/** Por qué no se puede pedir un producto de una colección que no está vigente. */
export function notOrderableMessage(productName: string, c: CollectionDates & { name: string }, now: Date = new Date()): string | null {
  const status = collectionStatus(c, now);
  if (status === 'UPCOMING') {
    return `"${productName}" es de la colección ${c.name}, que llega el ${DATE_FMT.format(new Date(c.startsAt as any))}.`;
  }
  if (status === 'ENDED') return `"${productName}" es de la colección ${c.name}, que ya terminó.`;
  return null;
}
