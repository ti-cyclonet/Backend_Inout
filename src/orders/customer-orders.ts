import { Order } from './entities/order.entity';
import { balanceDue } from './payment-plans';

/**
 * «Mis pedidos» de la tienda y correo de pedido recibido: lo que ve el
 * comprador de sus pedidos, sin datos internos ni de contacto.
 */

/** Pedidos de la cuenta que muestra la tienda (los más recientes). */
export const MAX_ACCOUNT_ORDERS = 50;

export interface CustomerOrderLine { name: string; quantity: number; subtotal: number }

export interface CustomerOrderSummary {
  token: string;
  orderCode: string;
  status: string;
  createdAt: Date;
  scheduledStart: Date | null;
  fulfillment: string | null;
  total: number;
  /** Lo que falta por pagar (0 si se canceló). */
  balanceDue: number;
  /** "Bandeja paisa y 2 más". */
  itemsText: string;
}

/** Líneas como las compró el cliente: los componentes de un combo se agrupan en el combo. */
export function customerOrderLines(items: any[] | null | undefined): CustomerOrderLine[] {
  const lines: CustomerOrderLine[] = [];
  const combos = new Map<string, CustomerOrderLine>();
  for (const i of items || []) {
    const subtotal = Number(i?.subtotal) || 0;
    if (!i?.combo?.groupId) {
      lines.push({ name: i?.productName || 'Producto', quantity: Number(i?.quantity) || 0, subtotal });
      continue;
    }
    let line = combos.get(i.combo.groupId);
    if (!line) {
      line = { name: i.combo.comboName || 'Combo', quantity: Number(i.combo.comboQuantity) || 1, subtotal: 0 };
      combos.set(i.combo.groupId, line);
      lines.push(line);
    }
    line.subtotal = Math.round((line.subtotal + subtotal) * 100) / 100;
  }
  return lines;
}

export function itemsText(lines: CustomerOrderLine[]): string {
  if (!lines.length) return '';
  return lines.length === 1 ? lines[0].name : `${lines[0].name} y ${lines.length - 1} más`;
}

export function customerOrderSummary(order: Order): CustomerOrderSummary {
  return {
    token: order.trackingToken!,
    orderCode: order.orderCode,
    status: order.status,
    createdAt: order.createdAt,
    scheduledStart: order.scheduledStart || null,
    fulfillment: order.fulfillment || null,
    total: Number(order.total) || 0,
    balanceDue: order.status === 'CANCELLED' ? 0 : balanceDue(order),
    itemsText: itemsText(customerOrderLines(order.items)),
  };
}
