import { BadRequestException } from '@nestjs/common';
import { normalizeSector, Sector } from '../business-modules/business-modules.catalog';
import { PART_ITEM_TYPES, PartItemType } from './magenta-parts.dto';

/**
 * «Vender a técnicos de Magenta»: el negocio decide si sus artículos salen en
 * el buscador de repuestos de Magenta. Funciones puras.
 */
export interface MagentaSales {
  enabled: boolean;
  /** Ciudad del almacén: Magenta muestra primero los de la ciudad del técnico. */
  city: string;
}

/**
 * Tipos de negocio que pueden vender repuestos o insumos a un técnico. A los
 * demás (moda, restaurante, belleza, salud, deportes) no se les ofrece.
 */
export const MAGENTA_SECTORS: Sector[] = ['general', 'hardware', 'retail', 'electronics', 'automotive', 'home', 'services', 'manufacturing'];

export const sellsToTechnicians = (sector: unknown): boolean => MAGENTA_SECTORS.includes(normalizeSector(sector));

/** Marca «lo ofrezco a los técnicos» de un artículo. */
export interface PartMark { itemType: PartItemType; itemId: string; marked: boolean }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Artículos que el negocio marcó o desmarcó. Sin lista no cambia ninguno. */
export function validateMarks(raw: any): PartMark[] {
  if (raw === undefined || raw === null) return [];
  const valid = Array.isArray(raw) && raw.length <= 5000
    && raw.every((m) => PART_ITEM_TYPES.includes(m?.itemType) && UUID.test(String(m?.itemId)) && typeof m?.marked === 'boolean');
  if (!valid) throw new BadRequestException('Revisa los artículos que marcaste.');
  return raw.map(({ itemType, itemId, marked }) => ({ itemType, itemId, marked }));
}

/**
 * Versión de los documentos legales de la tienda que el técnico acepta en cada
 * pedido. Debe ser la misma de `legal/marketplace-legal.ts` en Frontend_Inout.
 */
export const STORE_LEGAL_VERSIONS = { terms: '2026-09-25', habeasData: '2026-09-25' } as const;

/** Sin tildes, en minúsculas y con espacios sencillos. */
export const plain = (v: unknown): string =>
  String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Municipios vecinos: un técnico de Turbaco le compra a un almacén de
 * Cartagena. No van nombres que también son de otra región (p. ej. Barbosa).
 */
const NEIGHBORS: Record<string, string[]> = {
  bogota: ['soacha', 'chia', 'cajica', 'cota', 'funza', 'mosquera', 'madrid', 'la calera'],
  medellin: ['bello', 'itagui', 'envigado', 'sabaneta', 'la estrella', 'caldas', 'copacabana', 'girardota'],
  cali: ['santiago de cali', 'yumbo', 'jamundi', 'palmira', 'candelaria'],
  barranquilla: ['soledad', 'malambo', 'puerto colombia', 'galapa'],
  cartagena: ['turbaco', 'turbana', 'arjona', 'clemencia'],
  bucaramanga: ['floridablanca', 'giron', 'piedecuesta'],
  cucuta: ['san jose de cucuta', 'los patios', 'villa del rosario', 'el zulia'],
  pereira: ['dosquebradas', 'la virginia'],
  manizales: ['villamaria'],
  armenia: ['calarca', 'circasia', 'la tebaida', 'montenegro'],
};
const MAIN_CITY = new Map(Object.entries(NEIGHBORS).flatMap(([city, near]) => near.map((n) => [n, city] as const)));

/** «Bogotá D.C.», «Bogotá, Colombia», «bogota» y «Soacha» son la misma ciudad para comprar. */
export function cityKey(v: unknown): string {
  const key = plain(String(v ?? '').split(/[,(/]/)[0]).replace(/\bd\.? ?c\.?$/, '').replace(/ de indias$/, '').replace(/[^a-zñ ]/g, '').trim();
  return MAIN_CITY.get(key) || key;
}

/** Palabras de la búsqueda (todas deben estar en el artículo). */
export function searchWords(q: unknown): string[] {
  return [...new Set(plain(q).split(' ').filter((w) => w.length > 0))].slice(0, 6);
}

export function resolveMagentaSales(raw: any): MagentaSales {
  const city = typeof raw?.city === 'string' ? raw.city.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  return { enabled: raw?.enabled === true && !!cityKey(city), city };
}

/**
 * Lo que guarda el negocio. Para vender debe decir su ciudad y tener nombre,
 * NIT y teléfono: el técnico los ve antes de comprar.
 */
export function validateMagentaSales(raw: any, business: { name: string; nit: string; phone: string }): MagentaSales {
  const value = resolveMagentaSales(raw);
  if (raw?.enabled !== true) return { ...value, enabled: false };
  if (!value.enabled) throw new BadRequestException('Escribe la ciudad de tu negocio.');
  const missing = [!business.name && 'el nombre', !business.nit && 'el NIT', !business.phone && 'un teléfono o WhatsApp'].filter(Boolean);
  if (missing.length) {
    throw new BadRequestException(`Para vender a técnicos completa ${missing.join(', ')} de tu negocio en Configuración: los verán antes de comprar.`);
  }
  return value;
}
