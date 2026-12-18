import { PAYMENT_METHODS, PaymentMethod } from '../credit/entities/receivable-payment.entity';

/**
 * CAJA Y MEDIOS DE PAGO: reglas puras (sin BD).
 *
 * - Cada negocio arma sus medios de pago ("Datáfono Bancolombia", "Nequi"),
 *   cada uno de un tipo base (PAYMENT_METHODS: efectivo, transferencia,
 *   tarjeta…). El tipo es lo que entienden la factura electrónica y los
 *   reportes; el medio agrega nombre, si pide número de aprobación y la
 *   comisión que cobra el banco o la plataforma.
 * - Una caja (sesión) se abre con una base en efectivo. Las ventas, abonos de
 *   cartera y pagos de pedidos que registra quien la abrió quedan en ella.
 *   El efectivo esperado = base + lo cobrado en efectivo + ingresos − retiros
 *   − gastos. Corte X: cuenta parcial, la caja sigue abierta. Corte Z: cierre.
 */

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export const METHOD_KIND_LABELS: Record<PaymentMethod, string> = {
  EFECTIVO: 'Efectivo',
  TRANSFERENCIA: 'Transferencia',
  TARJETA: 'Tarjeta',
  NEQUI: 'Nequi',
  DAVIPLATA: 'Daviplata',
  OTRO: 'Otro',
};

export const isMethodKind = (k: unknown): k is PaymentMethod => (PAYMENT_METHODS as readonly string[]).includes(String(k));

/** Medios con los que arranca un negocio (los mismos que tenía InOut fijos). */
export function defaultPaymentMethods(): { name: string; kind: PaymentMethod; requiresReference: boolean; commissionPercent: number; sortOrder: number }[] {
  return PAYMENT_METHODS.map((kind, i) => ({
    name: METHOD_KIND_LABELS[kind],
    kind,
    requiresReference: false,
    commissionPercent: 0,
    sortOrder: i + 1,
  }));
}

export interface MethodInput { name?: unknown; kind?: unknown; commissionPercent?: unknown }

/** Valida y limpia los datos de un medio de pago. Devuelve el mensaje de error o null. */
export function methodError(input: MethodInput, existingNames: string[]): string | null {
  const name = String(input.name ?? '').trim();
  if (input.name !== undefined) {
    if (!name) return 'El medio de pago necesita un nombre.';
    if (name.length > 60) return 'El nombre es muy largo (máximo 60 caracteres).';
    if (existingNames.some((n) => n.trim().toLowerCase() === name.toLowerCase())) return `Ya hay un medio de pago llamado «${name}».`;
  }
  if (input.kind !== undefined && !isMethodKind(input.kind)) return 'Tipo de medio de pago no válido.';
  if (input.commissionPercent !== undefined) {
    const c = Number(input.commissionPercent);
    if (!Number.isFinite(c) || c < 0 || c > 30) return 'La comisión debe estar entre 0 % y 30 %.';
  }
  return null;
}

/** Un cobro que entra a la caja, de cualquier origen. */
export interface CashInflow {
  source: 'VENTA' | 'ABONO' | 'PEDIDO';
  kind: string;
  methodId?: string | null;
  methodName?: string | null;
  amount: number;
}

export interface MethodInfo { id: string; name: string; kind: string; commissionPercent: number }

export interface SaleLike {
  strInvoiceCode?: string | null;
  total: number | string;
  /** Retenciones que practicó el cliente: no entran a la caja. */
  withheldTotal?: number | string | null;
  paymentType?: string | null;
  paymentMethod?: string | null;
  payments?: { method: string; amount: number; methodId?: string | null; methodName?: string | null }[] | null;
  strPaymentMethodId?: string | null;
  dtmVoidedAt?: Date | string | null;
  strSellerId?: string | null;
  strSellerName?: string | null;
}

/** Partes cobradas de una venta de contado (una sola, o las del pago dividido). */
export function saleInflows(sale: SaleLike): CashInflow[] {
  if (sale.dtmVoidedAt) return [];
  if (String(sale.paymentType || 'CONTADO').toUpperCase() === 'CREDITO') return [];
  const total = round2(Number(sale.total) - (Number(sale.withheldTotal) || 0));
  if (Array.isArray(sale.payments) && sale.payments.length) {
    return sale.payments.map((p) => ({ source: 'VENTA', kind: String(p.method || 'OTRO').toUpperCase(), methodId: p.methodId || null, methodName: p.methodName || null, amount: round2(p.amount) }));
  }
  return [{ source: 'VENTA', kind: String(sale.paymentMethod || 'EFECTIVO').toUpperCase(), methodId: sale.strPaymentMethodId || null, amount: total }];
}

export interface MovementLike { type: string; amount: number | string }

export const MOVEMENT_TYPES = ['RETIRO', 'GASTO', 'INGRESO'] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export interface MethodTotal { key: string; methodId: string | null; name: string; kind: string; count: number; amount: number; commission: number }

export interface SellerTotal { sellerId: string | null; name: string; count: number; total: number }

export interface SessionSummary {
  openingCash: number;
  /** Ventas vigentes de la caja por vendedor (contado y crédito). Cierres viejos no lo traen. */
  bySeller?: SellerTotal[];
  sales: { count: number; total: number; cashSalesTotal: number; withheld?: number; creditCount: number; creditTotal: number; voidedCount: number; voidedTotal: number; firstInvoice: string | null; lastInvoice: string | null };
  creditPayments: { count: number; total: number };
  orderPayments: { count: number; total: number };
  byMethod: MethodTotal[];
  collected: number;
  commissionTotal: number;
  movements: { withdrawals: number; expenses: number; deposits: number; count: number };
  cashIn: number;
  expectedCash: number;
}

/**
 * Resumen de una caja: lo vendido, lo cobrado por cada medio, los
 * movimientos de efectivo y el efectivo que debería haber.
 */
export function summarizeSession(input: {
  openingCash: number;
  sales: SaleLike[];
  creditPayments: { method: string; amount: number | string; paymentMethodId?: string | null }[];
  orderPayments: { method: string; amount: number | string; paymentMethodId?: string | null }[];
  movements: MovementLike[];
  methods: MethodInfo[];
}): SessionSummary {
  const methodsById = new Map(input.methods.map((m) => [m.id, m]));
  const inflows: CashInflow[] = [];
  const sales = { count: 0, total: 0, cashSalesTotal: 0, withheld: 0, creditCount: 0, creditTotal: 0, voidedCount: 0, voidedTotal: 0, firstInvoice: null as string | null, lastInvoice: null as string | null };

  const sellers = new Map<string, SellerTotal>();
  const codes = input.sales.map((s) => s.strInvoiceCode).filter((c): c is string => !!c).sort();
  sales.firstInvoice = codes[0] || null;
  sales.lastInvoice = codes[codes.length - 1] || null;
  for (const s of input.sales) {
    const total = round2(Number(s.total));
    if (s.dtmVoidedAt) { sales.voidedCount++; sales.voidedTotal = round2(sales.voidedTotal + total); continue; }
    sales.count++;
    sales.total = round2(sales.total + total);
    const sk = s.strSellerId || '';
    const sr = sellers.get(sk) || { sellerId: s.strSellerId || null, name: String(s.strSellerName || '').trim() || (s.strSellerId ? 'Vendedor' : 'Sin vendedor'), count: 0, total: 0 };
    sr.count++;
    sr.total = round2(sr.total + total);
    sellers.set(sk, sr);
    if (String(s.paymentType || 'CONTADO').toUpperCase() === 'CREDITO') { sales.creditCount++; sales.creditTotal = round2(sales.creditTotal + total); continue; }
    sales.cashSalesTotal = round2(sales.cashSalesTotal + total);
    sales.withheld = round2(sales.withheld + (Number(s.withheldTotal) || 0));
    inflows.push(...saleInflows(s));
  }
  const creditPayments = { count: 0, total: 0 };
  for (const p of input.creditPayments) {
    creditPayments.count++;
    creditPayments.total = round2(creditPayments.total + Number(p.amount));
    inflows.push({ source: 'ABONO', kind: String(p.method).toUpperCase(), methodId: p.paymentMethodId || null, amount: round2(Number(p.amount)) });
  }
  const orderPayments = { count: 0, total: 0 };
  for (const p of input.orderPayments) {
    orderPayments.count++;
    orderPayments.total = round2(orderPayments.total + Number(p.amount));
    inflows.push({ source: 'PEDIDO', kind: String(p.method).toUpperCase(), methodId: p.paymentMethodId || null, amount: round2(Number(p.amount)) });
  }

  // Por medio: el configurado si se sabe; si no, el tipo base
  const byKey = new Map<string, MethodTotal>();
  for (const f of inflows) {
    const m = f.methodId ? methodsById.get(f.methodId) : undefined;
    const key = m ? m.id : `kind:${f.kind}`;
    const row = byKey.get(key) || {
      key,
      methodId: m?.id || null,
      name: m?.name || f.methodName || METHOD_KIND_LABELS[f.kind as PaymentMethod] || (f.kind === 'PUNTOS' ? 'Puntos' : f.kind),
      kind: m?.kind || f.kind,
      count: 0,
      amount: 0,
      commission: 0,
    };
    row.count++;
    row.amount = round2(row.amount + f.amount);
    byKey.set(key, row);
  }
  for (const row of byKey.values()) {
    const pct = row.methodId ? Number(methodsById.get(row.methodId)?.commissionPercent) || 0 : 0;
    row.commission = round2((row.amount * pct) / 100);
  }
  const byMethod = [...byKey.values()].sort((a, b) => (a.kind === 'EFECTIVO' ? -1 : 0) - (b.kind === 'EFECTIVO' ? -1 : 0) || b.amount - a.amount);

  const movements = { withdrawals: 0, expenses: 0, deposits: 0, count: input.movements.length };
  for (const mv of input.movements) {
    const a = round2(Number(mv.amount));
    if (mv.type === 'RETIRO') movements.withdrawals = round2(movements.withdrawals + a);
    else if (mv.type === 'GASTO') movements.expenses = round2(movements.expenses + a);
    else if (mv.type === 'INGRESO') movements.deposits = round2(movements.deposits + a);
  }

  const cashIn = round2(inflows.filter((f) => f.kind === 'EFECTIVO').reduce((s, f) => s + f.amount, 0));
  const openingCash = round2(input.openingCash);
  return {
    openingCash,
    bySeller: [...sellers.values()].sort((a, b) => (a.sellerId ? 0 : 1) - (b.sellerId ? 0 : 1) || b.total - a.total),
    sales,
    creditPayments,
    orderPayments,
    byMethod,
    collected: round2(inflows.reduce((s, f) => s + f.amount, 0)),
    commissionTotal: round2(byMethod.reduce((s, r) => s + r.commission, 0)),
    movements,
    cashIn,
    expectedCash: round2(openingCash + cashIn + movements.deposits - movements.withdrawals - movements.expenses),
  };
}

/** Efectivo disponible para retirar o pagar un gasto (no se puede sacar más de lo que hay). */
export function cashAvailable(summary: Pick<SessionSummary, 'expectedCash'>): number {
  return Math.max(0, round2(summary.expectedCash));
}

/** Siguiente consecutivo con prefijo (CJ-00001, RC-00001). */
export function nextCode(prefix: string, last: string | null | undefined): string {
  const n = last ? parseInt(String(last).split('-').pop() || '0', 10) : 0;
  return `${prefix}-${String((Number.isFinite(n) ? n : 0) + 1).padStart(5, '0')}`;
}
