import { computeWithholdings, conceptError, withheldTotal, WithholdingConceptLike } from './withholdings.rules';

const c = (over: Partial<WithholdingConceptLike>): WithholdingConceptLike => ({
  id: 'x', type: 'FUENTE', name: 'Compras 2,5 %', dianCode: null, rate: 2.5, minBase: 0, appliesTo: 'AMBAS', active: true, ...over,
});

describe('retenciones', () => {
  it('fuente sobre la base antes de IVA y ReteIVA sobre el IVA', () => {
    const r = computeWithholdings([c({ id: 'f' }), c({ id: 'i', type: 'IVA', name: 'ReteIVA', rate: 15 })], 'COMPRAS', { taxable: 1_000_000, tax: 190_000 });
    expect(r.map((w) => [w.conceptId, w.base, w.amount])).toEqual([['f', 1_000_000, 25_000], ['i', 190_000, 28_500]]);
    expect(withheldTotal(r)).toBe(53_500);
  });

  it('no aplica si la base no llega a la base mínima', () => {
    expect(computeWithholdings([c({ minBase: 498_000 })], 'COMPRAS', { taxable: 400_000, tax: 0 })).toEqual([]);
    expect(computeWithholdings([c({ minBase: 400_000 })], 'COMPRAS', { taxable: 400_000, tax: 0 })[0].amount).toBe(10_000);
  });

  it('la base mínima de ReteIVA se mide con la compra, no con el IVA', () => {
    const r = computeWithholdings([c({ type: 'IVA', rate: 15, minBase: 524_000 })], 'COMPRAS', { taxable: 600_000, tax: 114_000 });
    expect(r[0]).toMatchObject({ base: 114_000, amount: 17_100 });
    expect(computeWithholdings([c({ type: 'IVA', rate: 15, minBase: 524_000 })], 'COMPRAS', { taxable: 500_000, tax: 95_000 })).toEqual([]);
  });

  it('ReteIVA sin IVA no aplica', () => {
    expect(computeWithholdings([c({ type: 'IVA', rate: 15 })], 'COMPRAS', { taxable: 500_000, tax: 0 })).toEqual([]);
  });

  it('ICA con tarifa por mil escrita en % y redondeo a centavos', () => {
    expect(computeWithholdings([c({ type: 'ICA', rate: 0.966 })], 'VENTAS', { taxable: 123_457, tax: 0 })[0].amount).toBe(1192.59);
  });

  it('rechaza dos del mismo tipo, inactivas y del lado equivocado', () => {
    expect(() => computeWithholdings([c({ id: 'a' }), c({ id: 'b' })], 'COMPRAS', { taxable: 1, tax: 0 })).toThrow('Solo va una Retención en la fuente');
    expect(() => computeWithholdings([c({ active: false })], 'COMPRAS', { taxable: 1, tax: 0 })).toThrow('inactiva');
    expect(() => computeWithholdings([c({ appliesTo: 'VENTAS' })], 'COMPRAS', { taxable: 1, tax: 0 })).toThrow('no aplica a las compras');
  });

  it('valida el concepto', () => {
    expect(conceptError({ type: 'FUENTE', name: 'Compras', rate: 2.5, minBase: 0, appliesTo: 'AMBAS' })).toBeNull();
    expect(conceptError({ type: 'RENTA', name: 'Compras', rate: 2.5, appliesTo: 'AMBAS' })).toMatch('tipo');
    expect(conceptError({ type: 'FUENTE', name: 'Co', rate: 2.5, appliesTo: 'AMBAS' })).toMatch('nombre');
    expect(conceptError({ type: 'ICA', name: 'ICA Bogotá', rate: 9.66, appliesTo: 'AMBAS' })).toMatch('9,66 por mil = 0,966 %');
    expect(conceptError({ type: 'ICA', name: 'ICA Bogotá', rate: 0.966, appliesTo: 'AMBAS' })).toBeNull();
    expect(conceptError({ type: 'FUENTE', name: 'Compras', rate: 2.12345, appliesTo: 'AMBAS' })).toMatch('4 decimales');
    expect(conceptError({ type: 'FUENTE', name: 'Compras', rate: 2.5, appliesTo: 'TODO' })).toMatch('compras, ventas');
  });
});
