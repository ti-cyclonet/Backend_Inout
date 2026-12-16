import { NO_SELLER, reportRange, saleUnits, sellerLabel, sellerReport } from './seller-report';

describe('ventas por vendedor', () => {
  const sale = (o: any) => ({ total: 0, profit: 0, paymentType: 'CONTADO', items: [{ quantity: 1 }], dtmVoidedAt: null, ...o });

  it('agrupa por vendedor, suma total, unidades, utilidad y ticket promedio', () => {
    const r = sellerReport([
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 100000, profit: 30000, items: [{ quantity: 2 }, { quantity: 1 }] }),
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 50000, profit: 10000, paymentType: 'CREDITO' }),
      sale({ strSellerId: 'u2', strSellerName: 'Mateo', total: 200000, profit: 80000 }),
    ]);
    expect(r.rows.map((x) => x.sellerName)).toEqual(['Mateo', 'Laura']);
    const laura = r.rows[1];
    expect(laura).toMatchObject({ count: 2, total: 150000, creditTotal: 50000, units: 4, profit: 40000, avgTicket: 75000 });
    expect(r.totals).toMatchObject({ count: 3, total: 350000, units: 5, profit: 120000, sellers: 2 });
    expect(r.rows[0].share + r.rows[1].share).toBeCloseTo(100, 0);
  });

  it('las anuladas no suman pero se cuentan aparte', () => {
    const r = sellerReport([
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 100000 }),
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 40000, dtmVoidedAt: new Date() }),
    ]);
    expect(r.rows[0]).toMatchObject({ count: 1, total: 100000, voidedCount: 1, voidedTotal: 40000 });
    expect(r.totals.voidedCount).toBe(1);
  });

  it('las ventas sin vendedor quedan al final como «Sin vendedor»', () => {
    const r = sellerReport([
      sale({ total: 900000 }),
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 1000 }),
    ]);
    expect(r.rows[1]).toMatchObject({ sellerId: NO_SELLER, sellerName: 'Sin vendedor', total: 900000 });
    expect(r.totals.sellers).toBe(1);
  });

  it('usa el nombre más reciente del vendedor', () => {
    const r = sellerReport([
      sale({ strSellerId: 'u1', strSellerName: 'Lau', total: 1, dtmCreationDate: '2026-12-01T10:00:00Z' }),
      sale({ strSellerId: 'u1', strSellerName: 'Laura Gómez', total: 1, dtmCreationDate: '2026-12-10T10:00:00Z' }),
      sale({ strSellerId: 'u1', strSellerName: '', total: 1, dtmCreationDate: '2026-12-11T10:00:00Z' }),
    ]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].sellerName).toBe('Laura Gómez');
  });

  it('unidades de ventas viejas salen de la cantidad del encabezado', () => {
    expect(saleUnits({ total: 1, items: null, fltQuantity: '3' })).toBe(3);
    expect(saleUnits({ total: 1, items: [{ quantity: '1.5' }, { quantity: 2 }] })).toBe(3.5);
  });

  it('etiqueta: nombre recortado, o genérico', () => {
    expect(sellerLabel('u1', '  Ana  ')).toBe('Ana');
    expect(sellerLabel('u1', '')).toBe('Vendedor');
    expect(sellerLabel(null, null)).toBe('Sin vendedor');
  });

  it('rango: por defecto el mes en curso de Colombia; invierte si viene al revés', () => {
    const now = new Date('2026-12-01T03:00:00Z'); // 30 nov a las 10 p. m. en Colombia
    expect(reportRange(undefined, undefined, now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(reportRange('2026-12-10', '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-10' });
    expect(reportRange('basura', '2026-12-05', now)).toEqual({ from: '2026-11-01', to: '2026-12-05' });
  });
});
