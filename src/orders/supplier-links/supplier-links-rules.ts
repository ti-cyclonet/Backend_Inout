import { randomInt } from 'crypto';

/**
 * Tienda ↔ taller enlazados (dos negocios de InOut). La TIENDA vende prendas
 * que fabrica el TALLER: cuando la tienda pasa un pedido a "En producción",
 * InOut le crea el pedido al taller con lo que falta por fabricar (y las
 * condiciones de la prenda); cuando el taller lo entrega, el stock entra a la
 * tienda y su pedido pasa a "Listo". Funciones puras (supplier-links-rules.spec.ts).
 */

export const LINK_STATUSES = ['PENDING', 'ACTIVE', 'REVOKED'] as const;
export type LinkStatus = (typeof LINK_STATUSES)[number];

/** Sin 0/O ni 1/I/L: se dicta por teléfono sin confusiones. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Código de invitación: "TLR-7K3P9Q". */
export function newInviteCode(rand: (max: number) => number = randomInt): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[rand(CODE_ALPHABET.length)];
  return `TLR-${s}`;
}

/** Lo que escribe el taller → código normalizado ("tlr 7k3p9q" → "TLR-7K3P9Q"); null si no tiene forma de código. */
export function normalizeInviteCode(raw: unknown): string | null {
  const s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = s.startsWith('TLR') ? s.slice(3) : s;
  if (body.length !== 6 || [...body].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return `TLR-${body}`;
}

/** Línea del pedido de la tienda que se le pide al taller. */
export interface ForwardLine {
  /** Producto de la tienda. */
  storeProductId: string;
  storeProductName: string;
  /** Producto del taller que la fabrica. */
  workshopProductId: string;
  quantity: number;
  custom?: Record<string, any> | null;
}

export interface StoreLineLike {
  productId: string;
  productName?: string;
  itemType?: string;
  quantity?: number | string;
  toManufacture?: number | string;
  custom?: Record<string, any> | null;
}

export interface MappedProduct {
  strId: string;
  strSupplierLinkId: string | null;
  strSupplierProductId: string | null;
}

/**
 * Qué se le pide a cada taller: las líneas de productos enlazados con unidades
 * por fabricar (lo que la tienda tiene en stock no se pide). Agrupado por enlace.
 */
export function planForward(lines: StoreLineLike[], products: MappedProduct[]): Map<string, ForwardLine[]> {
  const byId = new Map(products.map((p) => [p.strId, p]));
  const out = new Map<string, ForwardLine[]>();
  for (const l of lines || []) {
    if ((l.itemType || 'product') !== 'product') continue;
    const p = byId.get(l.productId);
    if (!p?.strSupplierLinkId || !p.strSupplierProductId) continue;
    const qty = Number(l.toManufacture) || 0;
    if (qty <= 0) continue;
    const list = out.get(p.strSupplierLinkId) || [];
    list.push({
      storeProductId: p.strId,
      storeProductName: String(l.productName || ''),
      workshopProductId: p.strSupplierProductId,
      quantity: qty,
      ...(l.custom && typeof l.custom === 'object' ? { custom: l.custom } : {}),
    });
    out.set(p.strSupplierLinkId, list);
  }
  return out;
}

/** Pedido de la tienda tal como lo sigue: un registro por taller. */
export interface SupplierOrderRef {
  linkId: string;
  workshopTenantId: string;
  workshopName: string;
  orderId: string;
  orderCode: string;
  status: string;
  estimatedReadyAt: string | null;
  /** Lo pedido: producto de la tienda, unidades y costo por unidad (precio del taller). */
  lines: { storeProductId: string; quantity: number; unitCost: number }[];
  /** El stock ya entró a la tienda (el taller lo entregó). */
  received: boolean;
  cancellationReason?: string | null;
}

/** Ya llegaron todos los pedidos de los talleres (ninguno pendiente ni cancelado). */
export function allReceived(refs: SupplierOrderRef[] | null | undefined): boolean {
  const list = refs || [];
  return list.length > 0 && list.every((r) => r.received);
}

/** Estados en los que el pedido del taller aún no empezó a fabricarse (se puede cancelar con el de la tienda). */
export const WORKSHOP_NOT_STARTED = ['DRAFT', 'CONFIRMED'];
