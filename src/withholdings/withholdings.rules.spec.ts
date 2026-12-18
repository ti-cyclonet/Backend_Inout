import { computeWithholdings, conceptError, effectiveConcept, periodTaxParams, withheldTotal, WithholdingConceptLike } from './withholdings.rules';

const c = (over: Partial<WithholdingConceptLike>): WithholdingConceptLike => ({
  id: 'x', type: 'FUENTE', name: 'Compras 2,5 %', dianCode: null, rate: 2.5, usePeriodRate: false, minBaseUvt: 0, appliesTo: 'AMBAS', active: true, ...over,
});
/** Período de prueba: UVT 50.000, fuente 2,5 %, ICA 0,414 %. */
const P = { uvt: 50_000, fuente: 2.5, ica: 0.414 };

describe('retenciones', () => {
  it('fuente sobre la base antes de IVA y ReteIVA sobre el IVA', () => {
    const r = computeWithholdings([c({ id: 'f' }), c({ id: 'i', type: 'IVA', name: 'ReteIVA', rate: 15 })], 'COMPRAS', { taxable: 1_000_000, tax: 190_000 }, P);
    expect(r.map((w) => [w.conceptId, w.base, w.amount])).toEqual([['f', 1_000_000, 25_000], ['i', 190_000, 28_500]]);
    expect(withheldTotal(r)).toBe(53_500);
  });

  it('la base mínima va en UVT y se pasa a pesos con la UVT del período', () => {
    // 10 UVT × 50.000 = 500.000
    expect(computeWithholdings([c({ minBaseUvt: 10 })], 'COMPRAS', { taxable: 499_999, tax: 0 }, P)).toEqual([]);
    const r = computeWithholdings([c({ minBaseUvt: 10 })], 'COMPRAS', { taxable: 500_000, tax: 0 }, P)[0];
    expect(r).toMatchObject({ amount: 12_500, minBase: 500_000, uvt: 50_000 });
    // El período del año nuevo sube la UVT: la misma compra ya no llega a la base
    expect(computeWithholdings([c({ minBaseUvt: 10 })], 'COMPRAS', { taxable: 500_000, tax: 0 }, { ...P, uvt: 52_000 })).toEqual([]);
  });

  it('sin UVT en el período no calcula un concepto con base en UVT (pero sí uno sin base)', () => {
    expect(() => computeWithholdings([c({ minBaseUvt: 27 })], 'COMPRAS', { taxable: 1, tax: 0 }, { ...P, uvt: 0 })).toThrow('Valor de la UVT');
    expect(computeWithholdings([c({ minBaseUvt: 0 })], 'COMPRAS', { taxable: 100_000, tax: 0 }, { ...P, uvt: 0 })[0].uvt).toBeNull();
  });

  it('tarifa del período: RETENCION_FUENTE y RETENCION_ICA', () => {
    const r = computeWithholdings(
      [c({ id: 'f', rate: null, usePeriodRate: true }), c({ id: 'k', type: 'ICA', name: 'ICA', rate: null, usePeriodRate: true })],
      'VENTAS', { taxable: 200_000, tax: 0 }, P,
    );
    expect(r.map((w) => [w.conceptId, w.rate, w.rateSource, w.amount])).toEqual([['f', 2.5, 'PERIODO', 5_000], ['k', 0.414, 'PERIODO', 828]]);
    expect(() => computeWithholdings([c({ rate: null, usePeriodRate: true })], 'VENTAS', { taxable: 1, tax: 0 }, { ...P, fuente: 0 })).toThrow('Retención en la Fuente (%)');
  });

  it('effectiveConcept explica qué falta', () => {
    expect(effectiveConcept(c({ type: 'IVA', rate: null, usePeriodRate: true }), P)).toMatchObject({ problem: expect.stringContaining('no tiene tarifa en el período') });
    expect(effectiveConcept(c({ rate: null, usePeriodRate: true }), { ...P, fuente: 30 })).toMatchObject({ problem: expect.stringContaining('tope') });
  });

  it('lee los parámetros del período', () => {
    expect(periodTaxParams({ VALOR_UVT: 49799, RETENCION_FUENTE: 2.5, RETENCION_ICA: '0.966', IVA_PORCENTAJE: 19 })).toEqual({ uvt: 49799, fuente: 2.5, ica: 0.966 });
    expect(periodTaxParams(null)).toEqual({ uvt: 0, fuente: 0, ica: 0 });
  });

  it('la base mínima de ReteIVA se mide con la compra, no con el IVA', () => {
    const r = computeWithholdings([c({ type: 'IVA', rate: 15, minBaseUvt: 10 })], 'COMPRAS', { taxable: 600_000, tax: 114_000 }, P);
    expect(r[0]).toMatchObject({ base: 114_000, amount: 17_100 });
    expect(computeWithholdings([c({ type: 'IVA', rate: 15, minBaseUvt: 10 })], 'COMPRAS', { taxable: 400_000, tax: 76_000 }, P)).toEqual([]);
  });

  it('ICA con tarifa por mil escrita en % y redondeo a centavos', () => {
    expect(computeWithholdings([c({ type: 'ICA', rate: 0.966 })], 'VENTAS', { taxable: 123_457, tax: 0 }, P)[0].amount).toBe(1192.59);
  });

  it('rechaza dos del mismo tipo, inactivas y del lado equivocado', () => {
    expect(() => computeWithholdings([c({ id: 'a' }), c({ id: 'b' })], 'COMPRAS', { taxable: 1, tax: 0 }, P)).toThrow('Solo va una Retención en la fuente');
    expect(() => computeWithholdings([c({ active: false })], 'COMPRAS', { taxable: 1, tax: 0 }, P)).toThrow('inactiva');
    expect(() => computeWithholdings([c({ appliesTo: 'VENTAS' })], 'COMPRAS', { taxable: 1, tax: 0 }, P)).toThrow('no aplica a las compras');
  });

  it('valida el concepto', () => {
    expect(conceptError({ type: 'FUENTE', name: 'Compras', rate: 2.5, minBaseUvt: 27, appliesTo: 'AMBAS' })).toBeNull();
    expect(conceptError({ type: 'FUENTE', name: 'Compras', usePeriodRate: true, minBaseUvt: 10, appliesTo: 'AMBAS' })).toBeNull();
    expect(conceptError({ type: 'IVA', name: 'ReteIVA', usePeriodRate: true, appliesTo: 'AMBAS' })).toMatch('ReteIVA no tiene tarifa');
    expect(conceptError({ type: 'RENTA', name: 'Compras', rate: 2.5, appliesTo: 'AMBAS' })).toMatch('tipo');
    expect(conceptError({ type: 'FUENTE', name: 'Co', rate: 2.5, appliesTo: 'AMBAS' })).toMatch('nombre');
    expect(conceptError({ type: 'ICA', name: 'ICA Bogotá', rate: 9.66, appliesTo: 'AMBAS' })).toMatch('9,66 por mil = 0,966 %');
    expect(conceptError({ type: 'ICA', name: 'ICA Bogotá', rate: 0.966, appliesTo: 'AMBAS' })).toBeNull();
    expect(conceptError({ type: 'FUENTE', name: 'Compras', rate: 2.12345, appliesTo: 'AMBAS' })).toMatch('4 decimales');
    expect(conceptError({ type: 'FUENTE', name: 'Compras', rate: 2.5, minBaseUvt: 10.555, appliesTo: 'AMBAS' })).toMatch('2 decimales');
    expect(conceptError({ type: 'FUENTE', name: 'Compras', rate: 2.5, appliesTo: 'TODO' })).toMatch('compras, ventas');
  });
});
