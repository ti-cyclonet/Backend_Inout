/**
 * Reglas puras de la factura de compra y las cuentas por pagar a proveedores.
 *
 * - Los materiales entran con su costo unitario neto (lo que pesa en el costo
 *   promedio). El descuento, el IVA y los otros cargos de la factura (fletes,
 *   cuota de asociado…) solo cambian lo que se le debe al proveedor.
 * - El vencimiento es la fecha de la factura más el plazo del proveedor; plazo 0
 *   es de contado.
 */
export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export type InvoiceStatus = 'PENDIENTE' | 'PARCIAL' | 'PAGADA' | 'ANULADA';

export interface InvoiceLineInput { quantity: number; unitPrice: number }

export interface InvoiceTotals { subtotal: number; discount: number; tax: number; charges: number; total: number }

/** Subtotal de las líneas y total a pagar. Lanza un mensaje legible si algo no cuadra. */
export function invoiceTotals(lines: InvoiceLineInput[], discount = 0, tax = 0, charges = 0): InvoiceTotals {
  if (!lines.length) throw new Error('Agrega al menos un material a la factura.');
  for (const l of lines) {
    if (!(Number(l.quantity) > 0)) throw new Error('Cada material debe tener una cantidad mayor que 0.');
    if (!(Number(l.unitPrice) >= 0)) throw new Error('El costo unitario no puede ser negativo.');
  }
  const subtotal = round2(lines.reduce((s, l) => s + Number(l.quantity) * Number(l.unitPrice), 0));
  const d = round2(discount), t = round2(tax), c = round2(charges);
  if (d < 0 || t < 0 || c < 0) throw new Error('El descuento, el IVA y los otros cargos no pueden ser negativos.');
  if (d > subtotal + 0.005) throw new Error('El descuento no puede ser mayor que el subtotal.');
  return { subtotal, discount: d, tax: t, charges: c, total: round2(subtotal - d + t + c) };
}

/** YYYY-MM-DD de una fecha (o de un texto que ya lo trae). */
export function dayKey(d: Date | string): string {
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const x = new Date(d);
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
}

/** Vencimiento: fecha de la factura + plazo en días (0 = de contado, vence el mismo día). */
export function dueDate(date: string, termDays: number): string {
  const days = Math.max(0, Math.min(365, Math.round(Number(termDays) || 0)));
  const d = new Date(`${dayKey(date)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return dayKey(d);
}

export function invoiceStatus(total: number, paid: number, voided = false): InvoiceStatus {
  if (voided) return 'ANULADA';
  const balance = round2(total - paid);
  if (balance <= 0.005) return 'PAGADA';
  return paid > 0.005 ? 'PARCIAL' : 'PENDIENTE';
}

/** Días que faltan para el vencimiento (negativo = vencida hace N días). `today` es YYYY-MM-DD. */
export function daysToDue(due: string, today: string): number {
  const a = Date.parse(`${dayKey(due)}T00:00:00Z`), b = Date.parse(`${dayKey(today)}T00:00:00Z`);
  return Math.round((a - b) / 86400000);
}

export type Aging = 'VENCIDA' | 'VENCE_PRONTO' | 'AL_DIA';

/** Vencida, vence en los próximos 7 días (hoy incluido) o al día. */
export function aging(due: string, today: string, soonDays = 7): Aging {
  const d = daysToDue(due, today);
  if (d < 0) return 'VENCIDA';
  return d <= soonDays ? 'VENCE_PRONTO' : 'AL_DIA';
}

/** Valida un abono contra el saldo. */
export function paymentError(amount: number, balance: number): string | null {
  const a = round2(amount);
  if (!(a > 0)) return 'El abono debe ser mayor que 0.';
  if (a > round2(balance) + 0.005) return `El abono (${a}) es mayor que el saldo de la factura (${round2(balance)}).`;
  return null;
}

/**
 * Stock y costo promedio de un material al anular la entrada de una compra.
 * Sin stock suficiente no se puede anular (ya se usó o se vendió). Si el valor
 * que queda no tiene sentido (negativo o el stock queda en 0), el costo se deja como estaba.
 */
export function reverseEntry(stock: number, avgCost: number, qty: number, unitPrice: number): { stock: number; avgCost: number } {
  const s = Number(stock) || 0, q = Number(qty) || 0;
  if (q > s + 0.0001) throw new Error('No hay stock suficiente para devolver esta entrada.');
  const newStock = round2(s - q);
  if (newStock <= 0.0001) return { stock: 0, avgCost: Number(avgCost) || 0 };
  const value = s * (Number(avgCost) || 0) - q * (Number(unitPrice) || 0);
  if (value < 0) return { stock: newStock, avgCost: Number(avgCost) || 0 };
  return { stock: newStock, avgCost: value / newStock };
}

/** Costo promedio ponderado al entrar mercancía (la misma fórmula que ya usaban las compras). */
export function weightedEntry(stock: number, avgCost: number, qty: number, unitPrice: number): { stock: number; avgCost: number } {
  const s = Number(stock) || 0, q = Number(qty) || 0;
  const newStock = s + q;
  const value = s * (Number(avgCost) || 0) + q * (Number(unitPrice) || 0);
  return { stock: newStock, avgCost: newStock > 0 ? value / newStock : 0 };
}

/** Siguiente consecutivo con prefijo (FC-00001, PP-00001). */
export function nextCode(prefix: string, last: string | null | undefined): string {
  const n = last ? parseInt(String(last).split('-').pop() || '0', 10) : 0;
  return `${prefix}-${String((Number.isFinite(n) ? n : 0) + 1).padStart(5, '0')}`;
}
