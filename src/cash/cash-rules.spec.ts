import { defaultPaymentMethods, methodError, nextCode, saleInflows, summarizeSession } from './cash-rules';

const methods = [
  { id: 'm-efe', name: 'Efectivo', kind: 'EFECTIVO', commissionPercent: 0 },
  { id: 'm-dat', name: 'Datáfono Bancolombia', kind: 'TARJETA', commissionPercent: 2.5 },
  { id: 'm-neq', name: 'Nequi', kind: 'NEQUI', commissionPercent: 0 },
];

describe('caja: medios de pago', () => {
  it('arranca con los seis medios de siempre, en orden', () => {
    const d = defaultPaymentMethods();
    expect(d.map((m) => m.kind)).toEqual(['EFECTIVO', 'TRANSFERENCIA', 'TARJETA', 'NEQUI', 'DAVIPLATA', 'OTRO']);
    expect(d[0].name).toBe('Efectivo');
  });

  it('rechaza nombre vacío o repetido, tipo inválido y comisión fuera de rango', () => {
    expect(methodError({ name: '  ' }, [])).toMatch(/nombre/);
    expect(methodError({ name: 'nequi' }, ['Nequi'])).toMatch(/Ya hay/);
    expect(methodError({ name: 'Bold', kind: 'BITCOIN' }, [])).toMatch(/Tipo/);
    expect(methodError({ name: 'Bold', kind: 'TARJETA', commissionPercent: 45 }, [])).toMatch(/comisión/);
    expect(methodError({ name: 'Bold', kind: 'TARJETA', commissionPercent: 2.9 }, ['Nequi'])).toBeNull();
  });
});

describe('caja: resumen y efectivo esperado', () => {
  const summary = summarizeSession({
    openingCash: 100000,
    sales: [
      { strInvoiceCode: 'ABC-F-00002', total: 50000, paymentType: 'CONTADO', paymentMethod: 'EFECTIVO', strSellerId: 'u-ana', strSellerName: 'Ana' },
      { strInvoiceCode: 'ABC-F-00003', total: 80000, paymentType: 'CONTADO', paymentMethod: 'TARJETA', strPaymentMethodId: 'm-dat', strSellerId: 'u-leo', strSellerName: 'Leo' },
      // Dividido: 20.000 en efectivo + 30.000 por Nequi
      { strInvoiceCode: 'ABC-F-00004', total: 50000, paymentType: 'CONTADO', paymentMethod: 'MIXTO',
        payments: [{ method: 'EFECTIVO', amount: 20000 }, { method: 'NEQUI', amount: 30000, methodId: 'm-neq' }] },
      { strInvoiceCode: 'ABC-F-00005', total: 40000, paymentType: 'CREDITO', strSellerId: 'u-ana', strSellerName: 'Ana' },
      { strInvoiceCode: 'ABC-F-00006', total: 15000, paymentType: 'CONTADO', paymentMethod: 'EFECTIVO', dtmVoidedAt: new Date() },
    ],
    creditPayments: [{ method: 'EFECTIVO', amount: 10000 }],
    orderPayments: [{ method: 'TARJETA', amount: 20000, paymentMethodId: 'm-dat' }],
    movements: [{ type: 'RETIRO', amount: 60000 }, { type: 'GASTO', amount: 5000 }, { type: 'INGRESO', amount: 2000 }],
    methods,
  });

  it('cuenta ventas de contado, a crédito y anuladas por separado', () => {
    expect(summary.sales).toMatchObject({ count: 4, total: 220000, cashSalesTotal: 180000, creditCount: 1, creditTotal: 40000, voidedCount: 1, voidedTotal: 15000 });
    expect(summary.sales.firstInvoice).toBe('ABC-F-00002');
    expect(summary.sales.lastInvoice).toBe('ABC-F-00006');
  });

  it('ventas vigentes por vendedor (contado y crédito); sin vendedor al final', () => {
    expect(summary.bySeller).toEqual([
      { sellerId: 'u-ana', name: 'Ana', count: 2, total: 90000 },
      { sellerId: 'u-leo', name: 'Leo', count: 1, total: 80000 },
      { sellerId: null, name: 'Sin vendedor', count: 1, total: 50000 },
    ]);
  });

  it('agrupa lo cobrado por medio configurado, con la comisión estimada', () => {
    const dat = summary.byMethod.find((r) => r.methodId === 'm-dat')!;
    expect(dat).toMatchObject({ name: 'Datáfono Bancolombia', count: 2, amount: 100000, commission: 2500 });
    const efectivo = summary.byMethod.find((r) => r.kind === 'EFECTIVO')!;
    expect(efectivo).toMatchObject({ count: 3, amount: 80000 });
    expect(summary.byMethod[0].kind).toBe('EFECTIVO');
    expect(summary.collected).toBe(210000);
    expect(summary.commissionTotal).toBe(2500);
  });

  it('efectivo esperado = base + efectivo cobrado + ingresos − retiros − gastos', () => {
    // 100.000 + (50.000 + 20.000 + 10.000) + 2.000 − 60.000 − 5.000
    expect(summary.cashIn).toBe(80000);
    expect(summary.expectedCash).toBe(117000);
  });

  it('una venta anulada o a crédito no suma al cobro', () => {
    expect(saleInflows({ total: 10, paymentType: 'CREDITO' })).toEqual([]);
    // El cliente retuvo: a la caja entra el total menos la retención
    expect(saleInflows({ total: 1_190_000, withheldTotal: '53500.00', paymentMethod: 'TRANSFERENCIA' })[0].amount).toBe(1_136_500);
    expect(saleInflows({ total: 10, paymentMethod: 'EFECTIVO', dtmVoidedAt: '2026-12-01' })).toEqual([]);
  });
});

describe('caja: consecutivos', () => {
  it('sigue el último código del negocio', () => {
    expect(nextCode('CJ', null)).toBe('CJ-00001');
    expect(nextCode('CJ', 'CJ-00041')).toBe('CJ-00042');
  });
});
