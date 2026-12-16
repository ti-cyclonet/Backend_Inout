import { BUSINESS_GOAL, NO_SELLER, goalMonths, reportForViewer, reportRange, saleUnits, sellerLabel, sellerReport, sellerSettingError } from './seller-report';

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

  describe('comisiones y metas', () => {
    const sales = [
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 119000, tax: 19000, profit: 40000 }),
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 50000, tax: 0, paymentType: 'CREDITO' }),
      sale({ strSellerId: 'u1', strSellerName: 'Laura', total: 999999, tax: 0, dtmVoidedAt: new Date() }),
      sale({ strSellerId: 'u2', strSellerName: 'Mateo', total: 200000, tax: 0 }),
      sale({ total: 30000 }),
    ];
    const settings = [
      { sellerId: 'u1', commissionPercent: 5, monthlyGoal: 300000 },
      { sellerId: 'u2', commissionPercent: '2.5', monthlyGoal: null },
      { sellerId: 'u3', sellerName: 'Nuevo', commissionPercent: 3, monthlyGoal: 100000 },
      { sellerId: BUSINESS_GOAL, monthlyGoal: 1000000 },
    ];

    it('comisión = % sobre lo vendido sin IVA, con crédito y sin anuladas', () => {
      const r = sellerReport(sales, { settings, goalMonths: 1 });
      const laura = r.rows.find((x) => x.sellerId === 'u1')!;
      expect(laura).toMatchObject({ commissionBase: 150000, commissionPercent: 5, commission: 7500 });
      expect(r.rows.find((x) => x.sellerId === 'u2')).toMatchObject({ commissionPercent: 2.5, commission: 5000, goal: null, goalProgress: null });
      expect(r.rows.find((x) => x.sellerId === NO_SELLER)).toMatchObject({ commission: 0 });
      expect(r.totals.commission).toBe(12500);
    });

    it('meta y avance; quien tiene meta y no ha vendido sale en 0; meta del negocio', () => {
      const r = sellerReport(sales, { settings, goalMonths: 1 });
      expect(r.rows.find((x) => x.sellerId === 'u1')).toMatchObject({ goal: 300000, goalProgress: 56.3 });
      expect(r.rows.find((x) => x.sellerId === 'u3')).toMatchObject({ sellerName: 'Nuevo', total: 0, goal: 100000, goalProgress: 0 });
      expect(r.rows[r.rows.length - 1].sellerId).toBe(NO_SELLER);
      expect(r.totals).toMatchObject({ goal: 1000000, goalProgress: 39.9, sellers: 2 });
    });

    it('la meta mensual se multiplica por los meses; sin meses completos no aplica', () => {
      expect(sellerReport(sales, { settings, goalMonths: 3 }).rows.find((x) => x.sellerId === 'u1')!.goal).toBe(900000);
      const r = sellerReport(sales, { settings, goalMonths: 0 });
      expect(r.rows.find((x) => x.sellerId === 'u1')!.goal).toBeNull();
      expect(r.rows.some((x) => x.sellerId === 'u3')).toBe(false);
      expect(r.totals.goal).toBeNull();
    });

    it('la comisión se limita a 0–50 %', () => {
      const r = sellerReport([sale({ strSellerId: 'u1', total: 100 })], { settings: [{ sellerId: 'u1', commissionPercent: 80 }] });
      expect(r.rows[0].commissionPercent).toBe(50);
    });

    it('meses de la meta según el período', () => {
      expect(goalMonths('2026-12-01', '2026-12-15', '2026-12-15')).toBe(1);
      expect(goalMonths('2026-11-01', '2026-11-30', '2026-12-15')).toBe(1);
      expect(goalMonths('2026-10-01', '2026-12-31', '2026-12-15')).toBe(3);
      expect(goalMonths('2026-12-15', '2026-12-15', '2026-12-15')).toBe(0);
      expect(goalMonths('2026-12-01', '2026-12-10', '2026-12-15')).toBe(0);
      expect(goalMonths('2026-02-01', '2026-02-28', '2026-12-15')).toBe(1);
    });

    it('quien no es administrador no recibe utilidad ni comisiones o metas ajenas', () => {
      const r = reportForViewer(sellerReport(sales, { settings, goalMonths: 1 }), 'u1', false);
      const laura = r.rows.find((x) => x.sellerId === 'u1')!, mateo = r.rows.find((x) => x.sellerId === 'u2')!;
      expect(laura).toMatchObject({ commission: 7500, goal: 300000, profit: null });
      expect(mateo).toMatchObject({ commission: null, commissionPercent: null, goal: null, goalProgress: null, profit: null, commissionBase: null });
      expect(r.totals).toMatchObject({ profit: null, commission: null, goal: 1000000 });
      const admin = reportForViewer(sellerReport(sales, { settings, goalMonths: 1 }), 'x', true);
      expect(admin.rows.find((x) => x.sellerId === 'u2')!.commission).toBe(5000);
    });

    it('valida la configuración', () => {
      expect(sellerSettingError({ commissionPercent: 5, monthlyGoal: 2000000 })).toBeNull();
      expect(sellerSettingError({ commissionPercent: 0, monthlyGoal: null })).toBeNull();
      expect(sellerSettingError({ commissionPercent: 51 })).toMatch(/entre 0 y 50/);
      expect(sellerSettingError({ commissionPercent: -1 })).toMatch(/entre 0 y 50/);
      expect(sellerSettingError({ commissionPercent: 1, monthlyGoal: -5 })).toMatch(/positivo/);
    });
  });
});
