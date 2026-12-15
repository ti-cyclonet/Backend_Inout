import {
  aging, daysToDue, dueDate, invoiceStatus, invoiceTotals, nextCode, paymentError, reverseEntry, weightedEntry,
} from './payables-rules';

describe('payables-rules', () => {
  describe('invoiceTotals', () => {
    it('suma las líneas y aplica descuento, IVA y otros cargos', () => {
      const t = invoiceTotals([{ quantity: 10, unitPrice: 5000 }, { quantity: 2, unitPrice: 12500 }], 5000, 13300, 8000);
      expect(t).toEqual({ subtotal: 75000, discount: 5000, tax: 13300, charges: 8000, total: 91300 });
    });
    it('sin líneas, cantidad 0 o valores negativos no pasa', () => {
      expect(() => invoiceTotals([])).toThrow(/al menos un material/);
      expect(() => invoiceTotals([{ quantity: 0, unitPrice: 1 }])).toThrow(/cantidad/);
      expect(() => invoiceTotals([{ quantity: 1, unitPrice: -1 }])).toThrow(/negativo/);
      expect(() => invoiceTotals([{ quantity: 1, unitPrice: 100 }], -1)).toThrow(/negativos/);
    });
    it('el descuento no puede pasar el subtotal', () => {
      expect(() => invoiceTotals([{ quantity: 1, unitPrice: 100 }], 101)).toThrow(/descuento/);
      expect(invoiceTotals([{ quantity: 1, unitPrice: 100 }], 100).total).toBe(0);
    });
    it('redondea a centavos', () => {
      expect(invoiceTotals([{ quantity: 3, unitPrice: 0.335 }]).subtotal).toBe(1.01);
    });
  });

  describe('dueDate', () => {
    it('suma el plazo; 0 es de contado', () => {
      expect(dueDate('2026-12-15', 30)).toBe('2027-01-14');
      expect(dueDate('2026-12-15', 0)).toBe('2026-12-15');
      expect(dueDate('2026-02-20T10:00:00Z', 10)).toBe('2026-03-02');
    });
    it('acota el plazo entre 0 y 365 días', () => {
      expect(dueDate('2026-01-01', -5)).toBe('2026-01-01');
      expect(dueDate('2026-01-01', 999)).toBe('2027-01-01');
    });
  });

  describe('estado y antigüedad', () => {
    it('pendiente, parcial, pagada y anulada', () => {
      expect(invoiceStatus(1000, 0)).toBe('PENDIENTE');
      expect(invoiceStatus(1000, 400)).toBe('PARCIAL');
      expect(invoiceStatus(1000, 1000)).toBe('PAGADA');
      expect(invoiceStatus(1000, 0, true)).toBe('ANULADA');
      expect(invoiceStatus(0, 0)).toBe('PAGADA');
    });
    it('vencida, vence pronto (7 días con hoy) y al día', () => {
      expect(daysToDue('2026-12-10', '2026-12-15')).toBe(-5);
      expect(aging('2026-12-14', '2026-12-15')).toBe('VENCIDA');
      expect(aging('2026-12-15', '2026-12-15')).toBe('VENCE_PRONTO');
      expect(aging('2026-12-22', '2026-12-15')).toBe('VENCE_PRONTO');
      expect(aging('2026-12-23', '2026-12-15')).toBe('AL_DIA');
    });
  });

  describe('paymentError', () => {
    it('el abono debe ser positivo y no pasar el saldo', () => {
      expect(paymentError(0, 100)).toMatch(/mayor que 0/);
      expect(paymentError(100.01, 100)).toMatch(/mayor que el saldo/);
      expect(paymentError(100, 100)).toBeNull();
      expect(paymentError(30, 100)).toBeNull();
    });
  });

  describe('costo promedio', () => {
    it('entrar y anular la misma entrada deja el costo como estaba', () => {
      const a = weightedEntry(10, 1000, 10, 2000);
      expect(a).toEqual({ stock: 20, avgCost: 1500 });
      const b = reverseEntry(a.stock, a.avgCost, 10, 2000);
      expect(b.stock).toBe(10);
      expect(b.avgCost).toBeCloseTo(1000, 6);
    });
    it('sin stock suficiente no se puede anular', () => {
      expect(() => reverseEntry(5, 1000, 6, 1000)).toThrow(/stock suficiente/);
    });
    it('si el stock queda en 0 o el valor no cuadra, conserva el costo', () => {
      expect(reverseEntry(10, 1500, 10, 2000)).toEqual({ stock: 0, avgCost: 1500 });
      expect(reverseEntry(10, 100, 5, 1000)).toEqual({ stock: 5, avgCost: 100 });
    });
  });

  it('nextCode', () => {
    expect(nextCode('FC', null)).toBe('FC-00001');
    expect(nextCode('FC', 'FC-00041')).toBe('FC-00042');
    expect(nextCode('PP', 'raro')).toBe('PP-00001');
  });
});
