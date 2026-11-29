import { BadRequestException } from '@nestjs/common';

/**
 * Condiciones de compra por prenda (tiendas de moda, confección a la medida):
 * el cliente indica talla, medidas, tela, color e indicaciones al agregar el
 * producto. La tienda decide si las pide y con qué listas
 * (marketplace_config.orderCustom). Cada línea del pedido guarda lo indicado
 * en `custom`, que viaja al pedido, a la venta y a los comprobantes.
 * Funciones puras (order-custom.spec.ts). Mismo criterio en el frontend.
 */

export const ORDER_CUSTOM_LIMITS = {
  listItems: 20,
  option: 40,
  notes: 300,
  measureMin: 10,
  measureMax: 250,
} as const;

export interface OrderCustomSettings {
  /** La tienda pide condiciones de compra. */
  enabled: boolean;
  /** Tallas para escoger (vacío = no se pide talla). */
  sizes: string[];
  /** La talla es obligatoria (solo si hay tallas). */
  sizeRequired: boolean;
  /** Medidas en cm que puede indicar el cliente (vacío = no se piden). */
  measurements: string[];
  /** Telas sugeridas (el cliente también puede escribir otra si allowOther). */
  fabrics: string[];
  /** Colores sugeridos. */
  colors: string[];
  /** Se acepta tela o color escritos por el cliente ("Otra"). */
  allowOther: boolean;
  /** Campo libre de indicaciones. */
  allowNotes: boolean;
}

export const DEFAULT_ORDER_CUSTOM: OrderCustomSettings = {
  enabled: false,
  sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
  sizeRequired: true,
  measurements: ['Busto', 'Cintura', 'Cadera', 'Largo'],
  fabrics: ['Algodón', 'Lino', 'Lycra', 'Chifón', 'Seda'],
  colors: ['Negro', 'Blanco', 'Azul noche', 'Beige', 'Vino'],
  allowOther: true,
  allowNotes: true,
};

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function cleanList(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const out: string[] = [];
  for (const item of raw) {
    const v = clean(item, ORDER_CUSTOM_LIMITS.option);
    if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
    if (out.length >= ORDER_CUSTOM_LIMITS.listItems) break;
  }
  return out;
}

/** Configuración guardada → completa (null o incompleta = valores por defecto). */
export function resolveOrderCustom(raw: any): OrderCustomSettings {
  const d = DEFAULT_ORDER_CUSTOM;
  if (!raw || typeof raw !== 'object') return { ...d, sizes: [...d.sizes], measurements: [...d.measurements], fabrics: [...d.fabrics], colors: [...d.colors] };
  return {
    enabled: raw.enabled === true,
    sizes: cleanList(raw.sizes, d.sizes),
    sizeRequired: raw.sizeRequired !== false,
    measurements: cleanList(raw.measurements, d.measurements),
    fabrics: cleanList(raw.fabrics, d.fabrics),
    colors: cleanList(raw.colors, d.colors),
    allowOther: raw.allowOther !== false,
    allowNotes: raw.allowNotes !== false,
  };
}

/** Lo que indica el cliente en una línea. */
export interface LineCustom {
  size?: string;
  measurements?: { label: string; cm: number }[];
  fabric?: string;
  color?: string;
  notes?: string;
}

const inList = (list: string[], v: string) => list.find((o) => o.toLowerCase() === v.toLowerCase());

/**
 * Valida y normaliza lo indicado en una línea. Devuelve null si la tienda no
 * pide condiciones o si no se indicó nada. `productName` va en los mensajes.
 */
export function validateLineCustom(settings: OrderCustomSettings, raw: any, productName: string): LineCustom | null {
  if (!settings.enabled) return null;
  const input = raw && typeof raw === 'object' ? raw : {};
  const out: LineCustom = {};

  if (settings.sizes.length) {
    const size = clean(input.size, ORDER_CUSTOM_LIMITS.option);
    if (size) {
      const match = inList(settings.sizes, size);
      if (!match) throw new BadRequestException(`La talla "${size}" no está disponible para ${productName}.`);
      out.size = match;
    } else if (settings.sizeRequired) {
      throw new BadRequestException(`Elige la talla de ${productName}.`);
    }
  }

  if (settings.measurements.length && Array.isArray(input.measurements)) {
    const ms: { label: string; cm: number }[] = [];
    for (const m of input.measurements) {
      const label = inList(settings.measurements, clean(m?.label, ORDER_CUSTOM_LIMITS.option));
      if (!label || m?.cm === undefined || m?.cm === null || m?.cm === '') continue;
      const cm = Math.round(Number(m.cm) * 10) / 10;
      if (!Number.isFinite(cm) || cm < ORDER_CUSTOM_LIMITS.measureMin || cm > ORDER_CUSTOM_LIMITS.measureMax) {
        throw new BadRequestException(`La medida "${label}" de ${productName} debe estar entre ${ORDER_CUSTOM_LIMITS.measureMin} y ${ORDER_CUSTOM_LIMITS.measureMax} cm.`);
      }
      if (!ms.some((x) => x.label === label)) ms.push({ label, cm });
    }
    // En el orden de la lista de la tienda
    ms.sort((a, b) => settings.measurements.indexOf(a.label) - settings.measurements.indexOf(b.label));
    if (ms.length) out.measurements = ms;
  }

  for (const key of ['fabric', 'color'] as const) {
    const list = key === 'fabric' ? settings.fabrics : settings.colors;
    const value = clean(input[key], ORDER_CUSTOM_LIMITS.option);
    if (!value) continue;
    const match = inList(list, value);
    if (match) out[key] = match;
    else if (settings.allowOther) out[key] = value;
    else throw new BadRequestException(`${key === 'fabric' ? 'La tela' : 'El color'} "${value}" no está disponible para ${productName}.`);
  }

  if (settings.allowNotes) {
    const notes = String(input.notes ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, ORDER_CUSTOM_LIMITS.notes);
    if (notes) out.notes = notes;
  }

  return Object.keys(out).length ? out : null;
}

const fmtCm = (cm: number) => `${String(cm).replace('.', ',')} cm`;

/** Texto de lo indicado: ["Talla: M", "Medidas: Busto 92 cm, Cintura 74 cm", "Tela: Lino", …]. */
export function customText(custom: unknown): string[] {
  const c = custom as LineCustom;
  if (!c || typeof c !== 'object') return [];
  const out: string[] = [];
  if (c.size) out.push(`Talla: ${c.size}`);
  if (Array.isArray(c.measurements) && c.measurements.length) {
    out.push(`Medidas: ${c.measurements.map((m) => `${m.label} ${fmtCm(m.cm)}`).join(', ')}`);
  }
  if (c.fabric) out.push(`Tela: ${c.fabric}`);
  if (c.color) out.push(`Color: ${c.color}`);
  if (c.notes) out.push(`Indicaciones: ${c.notes}`);
  return out;
}

/** Configuración que manda el negocio desde su panel (se normaliza y valida). */
export function validateOrderCustomSettings(body: any): OrderCustomSettings {
  const s = resolveOrderCustom({ ...body, enabled: body?.enabled === true });
  if (s.enabled && !s.sizes.length && !s.measurements.length && !s.fabrics.length && !s.colors.length && !s.allowNotes && !s.allowOther) {
    throw new BadRequestException('Activa al menos una condición (talla, medidas, tela, color o indicaciones).');
  }
  return s;
}
