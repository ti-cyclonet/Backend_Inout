import { allReceived, newInviteCode, normalizeInviteCode, planForward } from './supplier-links-rules';

describe('Tienda ↔ taller enlazados', () => {
  it('código de invitación legible por teléfono', () => {
    const seq = [0, 1, 2, 3, 4, 5];
    let i = 0;
    expect(newInviteCode(() => seq[i++])).toBe('TLR-ABCDEF');
    for (let k = 0; k < 50; k++) expect(newInviteCode()).toMatch(/^TLR-[A-HJKMNP-Z2-9]{6}$/);
  });

  it('normaliza lo que escribe el taller', () => {
    expect(normalizeInviteCode(' tlr 7k3p9q ')).toBe('TLR-7K3P9Q');
    expect(normalizeInviteCode('7K3P9Q')).toBe('TLR-7K3P9Q');
    expect(normalizeInviteCode('TLR-7K3P9')).toBeNull();
    expect(normalizeInviteCode('TLR-7K3P0Q')).toBeNull(); // el 0 no existe en el alfabeto
    expect(normalizeInviteCode(null)).toBeNull();
  });

  describe('planForward', () => {
    const products = [
      { strId: 'p-vestido', strSupplierLinkId: 'link-1', strSupplierProductId: 'w-vestido' },
      { strId: 'p-falda', strSupplierLinkId: 'link-1', strSupplierProductId: 'w-falda' },
      { strId: 'p-blusa', strSupplierLinkId: 'link-2', strSupplierProductId: 'x-blusa' },
      { strId: 'p-propio', strSupplierLinkId: null, strSupplierProductId: null },
    ];

    it('pide a cada taller solo lo que falta por fabricar, con las condiciones', () => {
      const plan = planForward([
        { productId: 'p-vestido', productName: 'Vestido', quantity: 2, toManufacture: 2, custom: { size: 'M' } },
        { productId: 'p-falda', productName: 'Falda', quantity: 3, toManufacture: 1 },
        { productId: 'p-blusa', productName: 'Blusa', quantity: 1, toManufacture: 1 },
        { productId: 'p-propio', productName: 'Propio', quantity: 1, toManufacture: 1 },
        { productId: 'p-vestido', productName: 'Vestido', quantity: 1, toManufacture: 0 },
        { productId: 'p-vestido', productName: 'Bono', itemType: 'gift_card', quantity: 1, toManufacture: 1 },
      ], products);
      expect([...plan.keys()]).toEqual(['link-1', 'link-2']);
      expect(plan.get('link-1')).toEqual([
        { storeProductId: 'p-vestido', storeProductName: 'Vestido', workshopProductId: 'w-vestido', quantity: 2, custom: { size: 'M' } },
        { storeProductId: 'p-falda', storeProductName: 'Falda', workshopProductId: 'w-falda', quantity: 1 },
      ]);
      expect(plan.get('link-2')).toHaveLength(1);
    });

    it('sin productos enlazados no se pide nada', () => {
      expect(planForward([{ productId: 'p-propio', toManufacture: 4 }], products).size).toBe(0);
      expect(planForward([], products).size).toBe(0);
    });
  });

  it('allReceived: todos los talleres entregaron', () => {
    const ref = (received: boolean) => ({ received } as any);
    expect(allReceived([ref(true), ref(true)])).toBe(true);
    expect(allReceived([ref(true), ref(false)])).toBe(false);
    expect(allReceived([])).toBe(false);
    expect(allReceived(null)).toBe(false);
  });
});
