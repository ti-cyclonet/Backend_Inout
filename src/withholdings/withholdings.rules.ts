/**
 * Retenciones (Colombia): en la fuente (renta), de IVA y de ICA.
 *
 * - En las COMPRAS el negocio es el agente retenedor: le descuenta la retención
 *   al proveedor y la declara (formulario 350; ICA en su municipio). Lo que se le
 *   paga al proveedor es `total − retenciones`.
 * - En las VENTAS es el cliente quien retiene: el negocio recibe
 *   `total − retenciones` y lo retenido es un anticipo de sus impuestos.
 *
 * Bases: fuente e ICA sobre el valor antes de IVA; ReteIVA sobre el IVA. La base
 * mínima se compara SIEMPRE con el valor de la operación antes de IVA (también
 * en ReteIVA: la cuantía mínima es la de la compra, no la del IVA). Funciones puras
 * (withholdings.rules.spec.ts).
 */
export const WITHHOLDING_TYPES = ['FUENTE', 'IVA', 'ICA'] as const;
export type WithholdingType = (typeof WITHHOLDING_TYPES)[number];

export const WITHHOLDING_SIDES = ['COMPRAS', 'VENTAS', 'AMBAS'] as const;
export type WithholdingSide = (typeof WITHHOLDING_SIDES)[number];

export const TYPE_LABEL: Record<WithholdingType, string> = { FUENTE: 'Retención en la fuente', IVA: 'ReteIVA', ICA: 'ReteICA' };

/** Tope de tarifa (%): la fuente llega al 20 % (honorarios a no declarantes…), ReteIVA al 100 % del IVA. */
export const MAX_RATE: Record<WithholdingType, number> = { FUENTE: 20, IVA: 100, ICA: 5 };

export const MAX_CONCEPTS = 60;
export const MAX_PER_DOCUMENT = 6;

export interface WithholdingConceptLike {
  id: string;
  type: WithholdingType;
  name: string;
  dianCode?: string | null;
  /** Tarifa en % (ICA en ‰ se escribe en %: 9,66 ‰ = 0,966 %). */
  rate: number;
  minBase: number;
  appliesTo: WithholdingSide;
  active: boolean;
}

/** Retención aplicada a un documento (se guarda tal cual, con la tarifa de ese día). */
export interface AppliedWithholding {
  conceptId: string;
  type: WithholdingType;
  name: string;
  dianCode: string | null;
  rate: number;
  base: number;
  amount: number;
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export const sideMatches = (c: { appliesTo: WithholdingSide }, side: 'COMPRAS' | 'VENTAS') => c.appliesTo === 'AMBAS' || c.appliesTo === side;

/**
 * Retenciones de un documento. `taxable` = valor antes de IVA (ya con el
 * descuento), `tax` = IVA. Los conceptos que no llegan a su base mínima no
 * aplican (no salen en el resultado). Lanza un mensaje legible si algo no cuadra.
 */
export function computeWithholdings(
  concepts: WithholdingConceptLike[],
  side: 'COMPRAS' | 'VENTAS',
  amounts: { taxable: number; tax: number },
): AppliedWithholding[] {
  if (concepts.length > MAX_PER_DOCUMENT) throw new Error(`Máximo ${MAX_PER_DOCUMENT} retenciones por documento.`);
  const types = new Set<string>();
  const out: AppliedWithholding[] = [];
  for (const c of concepts) {
    if (!c.active) throw new Error(`La retención «${c.name}» está inactiva.`);
    if (!sideMatches(c, side)) throw new Error(`La retención «${c.name}» no aplica a las ${side === 'COMPRAS' ? 'compras' : 'ventas'}.`);
    if (types.has(c.type)) throw new Error(`Solo va una ${TYPE_LABEL[c.type]} por documento.`);
    types.add(c.type);
    const operation = round2(amounts.taxable);
    if (operation + 0.005 < Number(c.minBase || 0)) continue;
    const base = round2(c.type === 'IVA' ? amounts.tax : amounts.taxable);
    if (!(base > 0)) continue;
    const amount = round2((base * Number(c.rate)) / 100);
    if (!(amount > 0)) continue;
    out.push({ conceptId: c.id, type: c.type, name: c.name, dianCode: c.dianCode || null, rate: Number(c.rate), base, amount });
  }
  return out;
}

export const withheldTotal = (list: AppliedWithholding[] | null | undefined) => round2((list || []).reduce((s, w) => s + Number(w.amount || 0), 0));

/** Error del concepto (null si está bien). */
export function conceptError(c: { type?: string; name?: string; rate?: number; minBase?: number; appliesTo?: string; dianCode?: string | null }): string | null {
  if (!WITHHOLDING_TYPES.includes(c.type as WithholdingType)) return 'Elige el tipo: retención en la fuente, ReteIVA o ReteICA.';
  const name = String(c.name || '').trim();
  if (name.length < 3 || name.length > 80) return 'El nombre va de 3 a 80 caracteres.';
  const rate = Number(c.rate);
  const max = MAX_RATE[c.type as WithholdingType];
  if (!(rate > 0) || rate > max) {
    return `La tarifa va de más de 0 a ${max} %.` + (c.type === 'ICA' ? ' El ICA se escribe en %: 9,66 por mil = 0,966 %.' : '');
  }
  if (Math.abs(Math.round(rate * 10000) - rate * 10000) > 1e-6) return 'La tarifa admite hasta 4 decimales.';
  const minBase = Number(c.minBase ?? 0);
  if (!(minBase >= 0) || minBase > 1e10) return 'La base mínima no es válida.';
  if (!WITHHOLDING_SIDES.includes(c.appliesTo as WithholdingSide)) return 'Elige si aplica a compras, ventas o ambas.';
  if (c.dianCode && String(c.dianCode).trim().length > 20) return 'El código DIAN va hasta 20 caracteres.';
  return null;
}

/**
 * Conceptos frecuentes para empezar (tarifas del Estatuto Tributario). La base
 * mínima va en UVT: el negocio la pasa a pesos con el valor del año.
 */
export const PRESETS: { type: WithholdingType; name: string; rate: number; uvt: number; appliesTo: WithholdingSide }[] = [
  { type: 'FUENTE', name: 'Compras generales (declarantes)', rate: 2.5, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Compras generales (no declarantes)', rate: 3.5, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Servicios generales (declarantes)', rate: 4, uvt: 2, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Servicios generales (no declarantes)', rate: 6, uvt: 2, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Honorarios y comisiones (personas jurídicas)', rate: 11, uvt: 0, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Arrendamiento de inmuebles', rate: 3.5, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'IVA', name: 'ReteIVA 15 % del IVA', rate: 15, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'ICA', name: 'ReteICA comercio (tarifa de tu municipio)', rate: 0.414, uvt: 0, appliesTo: 'AMBAS' },
];
