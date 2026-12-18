import { PricingService } from './pricing.service';
import { CustomerPricing, itemKey } from '../price-lists/price-lists.rules';

const T = 'tenant-1';
const ACE = '11111111-1111-4111-8111-111111111111';
const product = { strId: ACE, strName: 'Acetaminofén', fltPrice: 2000, intCategoryId: null };

/** Precios con un producto de $2.000 y, si se pide, una promoción del 10 % sobre él. */
function service(promo = false) {
  const promotion = {
    strId: 'P1', strName: 'Martes 10 %', strStatus: 'active', strDiscountType: 'PERCENT', fltValue: 10,
    strScope: 'ALL', targets: [], strChannel: 'ALL',
    dtmStartDate: '2020-01-01', dtmEndDate: null, weekdays: null, strTimeFrom: null, strTimeTo: null,
  };
  const manager: any = {
    find: jest.fn(async () => (promo ? [promotion] : [])),
    findOne: jest.fn(async () => product),
  };
  const params: any = { getParams: jest.fn(async () => ({ PORCENTAJE_DESCUENTO_MAX: 100 })) };
  return new PricingService({ manager } as any, params);
}

const customer = (over: Partial<CustomerPricing> = {}): CustomerPricing => ({
  listId: 'L1', listName: 'Mayoristas', listDiscount: 0, customerDiscount: 0,
  tiers: new Map([[itemKey('product', ACE), [{ minQuantity: 1, price: 1900 }, { minQuantity: 12, price: 1500 }]]]),
  ...over,
});

const line = (quantity: number, unitPrice?: number) => [{ productId: ACE, itemType: 'product', quantity, ...(unitPrice !== undefined ? { unitPrice } : {}) }];

describe('PricingService con lista de precios del cliente', () => {
  it('sin cliente: precio normal', async () => {
    const r = await service().priceLines(T, line(2), 'POS', 'ENFORCE');
    expect(r.items[0].unitPrice).toBe(2000);
    expect(r.items[0].priceList).toBeUndefined();
  });

  it('usa la escala de la lista según la cantidad', async () => {
    const r1 = await service().priceLines(T, line(2), 'POS', 'ENFORCE', { customer: customer() });
    expect(r1.items[0]).toMatchObject({ unitPrice: 1900, listPrice: 2000, priceList: { label: 'Mayoristas', source: 'TIER' } });
    const r12 = await service().priceLines(T, line(12), 'POS', 'ENFORCE', { customer: customer() });
    expect(r12.items[0]).toMatchObject({ unitPrice: 1500, subtotal: 18000, priceList: { label: 'Mayoristas · desde 12' } });
    expect(r12.listSubtotal).toBe(24000);
    expect(r12.promoDiscount).toBe(0);
  });

  it('gana la promoción si deja el precio más bajo', async () => {
    const r = await service(true).priceLines(T, line(2), 'POS', 'ENFORCE', { customer: customer() });
    expect(r.items[0].unitPrice).toBe(1800);
    expect(r.items[0].promotion?.name).toBe('Martes 10 %');
    expect(r.items[0].priceList).toBeUndefined();
  });

  it('gana la lista si deja el precio más bajo que la promoción', async () => {
    const r = await service(true).priceLines(T, line(12), 'POS', 'ENFORCE', { customer: customer() });
    expect(r.items[0].unitPrice).toBe(1500);
    expect(r.items[0].promotion).toBeUndefined();
    expect(r.promoDiscount).toBe(0);
  });

  it('SUGGEST: sin precio usa el del cliente; con otro precio se respeta y no marca la lista', async () => {
    const s = await service().priceLines(T, line(12), 'POS', 'SUGGEST', { customer: customer() });
    expect(s.items[0].unitPrice).toBe(1500);
    expect(s.items[0].priceList).toBeDefined();
    const own = await service().priceLines(T, line(12, 1700), 'POS', 'SUGGEST', { customer: customer() });
    expect(own.items[0].unitPrice).toBe(1700);
    expect(own.items[0].priceList).toBeUndefined();
  });

  it('descuento propio del cliente sin lista', async () => {
    const r = await service().priceLines(T, line(1), 'POS', 'ENFORCE', { customer: customer({ listId: null, listName: null, customerDiscount: 5, tiers: new Map() }) });
    expect(r.items[0]).toMatchObject({ unitPrice: 1900, priceList: { source: 'CUSTOMER', label: 'Descuento del cliente −5 %' } });
  });
});
