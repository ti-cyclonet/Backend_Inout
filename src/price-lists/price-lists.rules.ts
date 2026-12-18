/**
 * Listas de precios: reglas puras.
 *
 * Precio de un cliente para un ítem, con su lista y su descuento:
 * 1. Si la lista fija un precio para el ítem, vale el de la escala más alta
 *    que alcance la cantidad («desde 12 unidades»).
 * 2. Si no, el precio normal con el % general de la lista.
 * 3. Sobre eso, el % de descuento propio del cliente.
 * Si nada aplica, el cliente paga el precio normal (resultado null).
 * La promoción vigente se compara después: gana el precio más bajo.
 */

export const PRICE_ITEM_TYPES = ['product', 'material', 'material_t', 'kit'] as const;
export type PriceItemType = (typeof PRICE_ITEM_TYPES)[number];

export const MAX_LIST_ITEMS = 2000;
export const MAX_PERCENT = 90;

export interface PriceTier { minQuantity: number; price: number }

/** Lo que define el precio de un cliente: su lista (si tiene) y su descuento. */
export interface CustomerPricing {
  listId: string | null;
  listName: string | null;
  /** % general de la lista para los ítems sin precio propio. */
  listDiscount: number;
  /** % de descuento propio del cliente. */
  customerDiscount: number;
  /** Escalas por ítem (`tipo:id`), de menor a mayor cantidad. */
  tiers: Map<string, PriceTier[]>;
}

export type PriceSource = 'TIER' | 'LIST' | 'CUSTOMER';

export interface CustomerPriceResult {
  price: number;
  source: PriceSource;
  /** Texto para la línea: «Mayoristas · desde 12», «Descuento del cliente 5 %». */
  label: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number) => `${Number(n.toFixed(2))} %`;

export const itemKey = (type: string, id: string) => `${type}:${id}`;

/** Escala que aplica para la cantidad (la de mayor mínimo que se alcanza). */
export function tierFor(tiers: PriceTier[] | undefined, quantity: number): PriceTier | null {
  if (!tiers?.length) return null;
  const q = quantity > 0 ? quantity : 1;
  let best: PriceTier | null = null;
  for (const t of tiers) if (t.minQuantity <= q + 1e-9 && (!best || t.minQuantity > best.minQuantity)) best = t;
  return best;
}

export function customerPrice(basePrice: number, key: string, quantity: number, cp: CustomerPricing | null): CustomerPriceResult | null {
  if (!cp) return null;
  let price: number | null = null;
  let source: PriceSource | null = null;
  let label = '';
  if (cp.listId) {
    const tier = tierFor(cp.tiers.get(key), quantity);
    if (tier) {
      price = tier.price; source = 'TIER';
      label = tier.minQuantity > 1 ? `${cp.listName} · desde ${Number(tier.minQuantity.toFixed(2))}` : `${cp.listName}`;
    } else if (cp.listDiscount > 0) {
      price = basePrice * (1 - cp.listDiscount / 100); source = 'LIST';
      label = `${cp.listName} −${pct(cp.listDiscount)}`;
    }
  }
  if (cp.customerDiscount > 0) {
    price = (price ?? basePrice) * (1 - cp.customerDiscount / 100);
    label = source ? `${label} · cliente −${pct(cp.customerDiscount)}` : `Descuento del cliente −${pct(cp.customerDiscount)}`;
    source = source ?? 'CUSTOMER';
  }
  if (price === null || !source) return null;
  return { price: round2(Math.max(0, price)), source, label };
}

// ── Validaciones ──

export function nameError(name: unknown): string | null {
  const n = String(name ?? '').trim();
  return n.length < 3 || n.length > 60 ? 'El nombre de la lista va de 3 a 60 caracteres.' : null;
}

export function percentError(value: unknown, what: string): string | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > MAX_PERCENT) return `${what} va de 0 a ${MAX_PERCENT} %.`;
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return `${what}: máximo dos decimales.`;
  return null;
}

export interface ListItemInput { itemType: string; itemId: string; minQuantity?: number; price: number }

export function itemsError(items: ListItemInput[]): string | null {
  if (!Array.isArray(items)) return 'Envía la lista de precios.';
  if (items.length > MAX_LIST_ITEMS) return `Una lista puede tener hasta ${MAX_LIST_ITEMS} precios.`;
  const seen = new Set<string>();
  for (const it of items) {
    if (!(PRICE_ITEM_TYPES as readonly string[]).includes(it?.itemType)) return 'Tipo de ítem no válido.';
    if (!/^[0-9a-f-]{36}$/i.test(String(it.itemId || ''))) return 'Ítem no válido.';
    const min = it.minQuantity === undefined || it.minQuantity === null ? 1 : Number(it.minQuantity);
    if (!Number.isFinite(min) || min < 1 || min > 1_000_000) return 'La cantidad mínima va de 1 a 1.000.000.';
    const price = Number(it.price);
    if (!Number.isFinite(price) || price < 0 || price > 10_000_000_000) return 'Cada precio debe ser un valor de 0 en adelante.';
    const k = `${itemKey(it.itemType, it.itemId)}@${min}`;
    if (seen.has(k)) return 'Hay un ítem repetido con la misma cantidad mínima.';
    seen.add(k);
  }
  return null;
}
