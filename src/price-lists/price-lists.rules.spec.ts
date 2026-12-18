import { CustomerPricing, customerPrice, itemKey, itemsError, nameError, percentError, tierFor } from './price-lists.rules';

const ID = '11111111-2222-3333-4444-555555555555';
const K = itemKey('product', ID);
const cp = (over: Partial<CustomerPricing> = {}): CustomerPricing => ({
  listId: 'L1', listName: 'Mayoristas', listDiscount: 0, customerDiscount: 0, tiers: new Map(), ...over,
});

describe('tierFor', () => {
  const tiers = [{ minQuantity: 1, price: 1800 }, { minQuantity: 12, price: 1500 }, { minQuantity: 50, price: 1300 }];
  it('toma la escala más alta que alcanza la cantidad', () => {
    expect(tierFor(tiers, 1)?.price).toBe(1800);
    expect(tierFor(tiers, 11.5)?.price).toBe(1800);
    expect(tierFor(tiers, 12)?.price).toBe(1500);
    expect(tierFor(tiers, 400)?.price).toBe(1300);
  });
  it('sin escala que alcance: null', () => {
    expect(tierFor([{ minQuantity: 12, price: 1500 }], 3)).toBeNull();
    expect(tierFor(undefined, 3)).toBeNull();
  });
  it('cantidad 0 cuenta como 1', () => expect(tierFor(tiers, 0)?.price).toBe(1800));
});

describe('customerPrice', () => {
  it('sin lista ni descuento: null (precio normal)', () => {
    expect(customerPrice(2000, K, 1, null)).toBeNull();
    expect(customerPrice(2000, K, 1, cp({ listId: null, listName: null }))).toBeNull();
    expect(customerPrice(2000, K, 1, cp())).toBeNull();
  });
  it('precio propio de la lista por escala', () => {
    const c = cp({ tiers: new Map([[K, [{ minQuantity: 1, price: 1800 }, { minQuantity: 12, price: 1500 }]]]) });
    expect(customerPrice(2000, K, 5, c)).toEqual({ price: 1800, source: 'TIER', label: 'Mayoristas' });
    expect(customerPrice(2000, K, 12, c)).toEqual({ price: 1500, source: 'TIER', label: 'Mayoristas · desde 12' });
  });
  it('escala que no alcanza: usa el % general de la lista', () => {
    const c = cp({ listDiscount: 10, tiers: new Map([[K, [{ minQuantity: 12, price: 1500 }]]]) });
    expect(customerPrice(2000, K, 3, c)).toEqual({ price: 1800, source: 'LIST', label: 'Mayoristas −10 %' });
  });
  it('% general para ítems sin precio propio', () => {
    expect(customerPrice(3333, K, 1, cp({ listDiscount: 7.5 }))?.price).toBe(3083.03);
  });
  it('descuento del cliente sobre el precio de la lista', () => {
    const c = cp({ listDiscount: 10, customerDiscount: 5 });
    expect(customerPrice(2000, K, 1, c)).toEqual({ price: 1710, source: 'LIST', label: 'Mayoristas −10 % · cliente −5 %' });
  });
  it('solo descuento del cliente', () => {
    expect(customerPrice(2000, K, 1, cp({ listId: null, listName: null, customerDiscount: 5 }))).toEqual({ price: 1900, source: 'CUSTOMER', label: 'Descuento del cliente −5 %' });
  });
  it('lista sin precio para el ítem y sin %: solo el descuento del cliente', () => {
    expect(customerPrice(2000, K, 1, cp({ customerDiscount: 3 }))?.source).toBe('CUSTOMER');
  });
});

describe('validaciones', () => {
  it('nombre', () => {
    expect(nameError('Mayoristas')).toBeNull();
    expect(nameError('  ab ')).toMatch(/3 a 60/);
    expect(nameError('x'.repeat(61))).toMatch(/3 a 60/);
  });
  it('porcentaje', () => {
    expect(percentError(0, 'El descuento')).toBeNull();
    expect(percentError(12.5, 'El descuento')).toBeNull();
    expect(percentError(91, 'El descuento')).toMatch(/0 a 90/);
    expect(percentError(-1, 'El descuento')).toMatch(/0 a 90/);
    expect(percentError('abc', 'El descuento')).toMatch(/0 a 90/);
    expect(percentError(1.234, 'El descuento')).toMatch(/dos decimales/);
  });
  it('ítems', () => {
    const ok = { itemType: 'product', itemId: ID, minQuantity: 1, price: 1800 };
    expect(itemsError([ok, { ...ok, minQuantity: 12, price: 1500 }])).toBeNull();
    expect(itemsError([ok, { ...ok }])).toMatch(/repetido/);
    expect(itemsError([{ ...ok, itemType: 'combo' }])).toMatch(/Tipo/);
    expect(itemsError([{ ...ok, itemId: 'x' }])).toMatch(/Ítem/);
    expect(itemsError([{ ...ok, minQuantity: 0 }])).toMatch(/mínima/);
    expect(itemsError([{ ...ok, price: -1 }])).toMatch(/precio/);
    expect(itemsError(Array.from({ length: 2001 }, (_, i) => ({ ...ok, minQuantity: i + 1 })))).toMatch(/2000/);
  });
});
