/**
 * Retenciones (Colombia): en la fuente (renta), de IVA y de ICA.
 *
 * - En las COMPRAS el negocio es el agente retenedor: le descuenta la retención
 *   al proveedor y la declara (formulario 350; ICA en su municipio). Lo que se le
 *   paga al proveedor es `total − retenciones`.
 * - En las VENTAS es el cliente quien retiene: el negocio recibe
 *   `total − retenciones` y lo retenido es un anticipo de sus impuestos.
 *
 * Los parámetros del período mandan: la base mínima de cada concepto va en UVT
 * y se pasa a pesos con VALOR_UVT; los conceptos con «tarifa del período» usan
 * RETENCION_FUENTE o RETENCION_ICA. Así, al abrir el período del año nuevo,
 * bases y tarifas generales se actualizan sin tocar el maestro.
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

/** Parámetro del período con la tarifa general de cada tipo (ReteIVA no tiene). */
export const PERIOD_RATE_PARAM: Partial<Record<WithholdingType, { code: string; label: string }>> = {
  FUENTE: { code: 'RETENCION_FUENTE', label: 'Retención en la Fuente (%)' },
  ICA: { code: 'RETENCION_ICA', label: 'Retención ICA (%)' },
};
export const UVT_PARAM = { code: 'VALOR_UVT', label: 'Valor de la UVT ($)' };

export const MAX_CONCEPTS = 60;
export const MAX_PER_DOCUMENT = 6;
export const MAX_UVT = 100_000;

export interface WithholdingConceptLike {
  id: string;
  type: WithholdingType;
  name: string;
  dianCode?: string | null;
  /** Tarifa propia en % (ICA en ‰ se escribe en %: 9,66 ‰ = 0,966 %). Null si usa la del período. */
  rate: number | null;
  /** Usa la tarifa general del período (RETENCION_FUENTE / RETENCION_ICA). */
  usePeriodRate: boolean;
  /** Base mínima en UVT (0 = desde el primer peso). */
  minBaseUvt: number;
  appliesTo: WithholdingSide;
  active: boolean;
}

/** Parámetros del período que usan las retenciones (0 = no configurado). */
export interface PeriodTaxParams { uvt: number; fuente: number; ica: number }

export function periodTaxParams(params: Record<string, any> | null | undefined): PeriodTaxParams {
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  return { uvt: n(params?.[UVT_PARAM.code]), fuente: n(params?.RETENCION_FUENTE), ica: n(params?.RETENCION_ICA) };
}

/** Retención aplicada a un documento (se guarda tal cual, con la tarifa, la base y la UVT de ese día). */
export interface AppliedWithholding {
  conceptId: string;
  type: WithholdingType;
  name: string;
  dianCode: string | null;
  rate: number;
  /** De dónde salió la tarifa. */
  rateSource: 'PERIODO' | 'CONCEPTO';
  base: number;
  amount: number;
  /** Base mínima en pesos y la UVT con que se calculó. */
  minBase: number;
  uvt: number | null;
}

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export const sideMatches = (c: { appliesTo: WithholdingSide }, side: 'COMPRAS' | 'VENTAS') => c.appliesTo === 'AMBAS' || c.appliesTo === side;

/**
 * Tarifa y base mínima en pesos de un concepto con los parámetros del período.
 * Devuelve el motivo (para mostrarlo) si al período le falta un parámetro.
 */
export function effectiveConcept(c: WithholdingConceptLike, p: PeriodTaxParams): { rate: number; minBase: number; rateSource: 'PERIODO' | 'CONCEPTO' } | { problem: string } {
  let rate: number;
  if (c.usePeriodRate) {
    const param = PERIOD_RATE_PARAM[c.type];
    if (!param) return { problem: `${TYPE_LABEL[c.type]} no tiene tarifa en el período: escribe la tarifa de «${c.name}».` };
    rate = c.type === 'FUENTE' ? p.fuente : p.ica;
    if (!(rate > 0)) return { problem: `Configura «${param.label}» en los parámetros del período para usar «${c.name}».` };
    if (rate > MAX_RATE[c.type]) return { problem: `«${param.label}» del período (${rate} %) pasa del tope de ${MAX_RATE[c.type]} %.` };
  } else {
    rate = Number(c.rate);
    if (!(rate > 0)) return { problem: `«${c.name}» no tiene tarifa.` };
  }
  const uvtCount = Number(c.minBaseUvt) || 0;
  if (uvtCount > 0 && !(p.uvt > 0)) return { problem: `Configura «${UVT_PARAM.label}» en los parámetros del período: «${c.name}» tiene base mínima de ${uvtCount} UVT.` };
  return { rate, minBase: uvtCount > 0 ? Math.round(uvtCount * p.uvt) : 0, rateSource: c.usePeriodRate ? 'PERIODO' : 'CONCEPTO' };
}

/**
 * Retenciones de un documento. `taxable` = valor antes de IVA (ya con el
 * descuento), `tax` = IVA. Los conceptos que no llegan a su base mínima no
 * aplican (no salen en el resultado). Lanza un mensaje legible si algo no cuadra.
 */
export function computeWithholdings(
  concepts: WithholdingConceptLike[],
  side: 'COMPRAS' | 'VENTAS',
  amounts: { taxable: number; tax: number },
  period: PeriodTaxParams,
): AppliedWithholding[] {
  if (concepts.length > MAX_PER_DOCUMENT) throw new Error(`Máximo ${MAX_PER_DOCUMENT} retenciones por documento.`);
  const types = new Set<string>();
  const out: AppliedWithholding[] = [];
  for (const c of concepts) {
    if (!c.active) throw new Error(`La retención «${c.name}» está inactiva.`);
    if (!sideMatches(c, side)) throw new Error(`La retención «${c.name}» no aplica a las ${side === 'COMPRAS' ? 'compras' : 'ventas'}.`);
    if (types.has(c.type)) throw new Error(`Solo va una ${TYPE_LABEL[c.type]} por documento.`);
    types.add(c.type);
    const eff = effectiveConcept(c, period);
    if ('problem' in eff) throw new Error(eff.problem);
    const operation = round2(amounts.taxable);
    if (operation + 0.005 < eff.minBase) continue;
    const base = round2(c.type === 'IVA' ? amounts.tax : amounts.taxable);
    if (!(base > 0)) continue;
    const amount = round2((base * eff.rate) / 100);
    if (!(amount > 0)) continue;
    out.push({
      conceptId: c.id, type: c.type, name: c.name, dianCode: c.dianCode || null, rate: eff.rate, rateSource: eff.rateSource,
      base, amount, minBase: eff.minBase, uvt: Number(c.minBaseUvt) > 0 ? period.uvt : null,
    });
  }
  return out;
}

export const withheldTotal = (list: AppliedWithholding[] | null | undefined) => round2((list || []).reduce((s, w) => s + Number(w.amount || 0), 0));

/** Error del concepto (null si está bien). */
export function conceptError(c: { type?: string; name?: string; rate?: number | null; usePeriodRate?: boolean; minBaseUvt?: number; appliesTo?: string; dianCode?: string | null }): string | null {
  if (!WITHHOLDING_TYPES.includes(c.type as WithholdingType)) return 'Elige el tipo: retención en la fuente, ReteIVA o ReteICA.';
  const type = c.type as WithholdingType;
  const name = String(c.name || '').trim();
  if (name.length < 3 || name.length > 80) return 'El nombre va de 3 a 80 caracteres.';
  if (c.usePeriodRate) {
    if (!PERIOD_RATE_PARAM[type]) return 'ReteIVA no tiene tarifa en el período: escribe su tarifa (% del IVA).';
  } else {
    const rate = Number(c.rate);
    const max = MAX_RATE[type];
    if (!(rate > 0) || rate > max) {
      return `La tarifa va de más de 0 a ${max} %.` + (type === 'ICA' ? ' El ICA se escribe en %: 9,66 por mil = 0,966 %.' : '');
    }
    if (Math.abs(Math.round(rate * 10000) - rate * 10000) > 1e-6) return 'La tarifa admite hasta 4 decimales.';
  }
  const uvt = Number(c.minBaseUvt ?? 0);
  if (!(uvt >= 0) || uvt > MAX_UVT) return `La base mínima va de 0 a ${MAX_UVT.toLocaleString('es-CO')} UVT.`;
  if (Math.abs(Math.round(uvt * 100) - uvt * 100) > 1e-6) return 'La base mínima admite hasta 2 decimales de UVT.';
  if (!WITHHOLDING_SIDES.includes(c.appliesTo as WithholdingSide)) return 'Elige si aplica a compras, ventas o ambas.';
  if (c.dianCode && String(c.dianCode).trim().length > 20) return 'El código DIAN va hasta 20 caracteres.';
  return null;
}

/**
 * Conceptos frecuentes para empezar (Estatuto Tributario). Base mínima en UVT;
 * los generales toman la tarifa del período.
 */
export const PRESETS: { type: WithholdingType; name: string; rate: number | null; usePeriodRate: boolean; uvt: number; appliesTo: WithholdingSide }[] = [
  { type: 'FUENTE', name: 'Compras generales (tarifa del período)', rate: null, usePeriodRate: true, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Compras generales (no declarantes)', rate: 3.5, usePeriodRate: false, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Servicios generales (declarantes)', rate: 4, usePeriodRate: false, uvt: 2, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Servicios generales (no declarantes)', rate: 6, usePeriodRate: false, uvt: 2, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Honorarios y comisiones (personas jurídicas)', rate: 11, usePeriodRate: false, uvt: 0, appliesTo: 'AMBAS' },
  { type: 'FUENTE', name: 'Arrendamiento de inmuebles', rate: 3.5, usePeriodRate: false, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'IVA', name: 'ReteIVA 15 % del IVA', rate: 15, usePeriodRate: false, uvt: 10, appliesTo: 'AMBAS' },
  { type: 'ICA', name: 'ReteICA (tarifa del período)', rate: null, usePeriodRate: true, uvt: 0, appliesTo: 'AMBAS' },
];
