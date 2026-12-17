/**
 * Lotes de un material y cómo los consume una venta (FEFO: primero el que
 * vence primero). Funciones puras (fefo.spec.ts); LotsService las aplica
 * sobre purchase_records.
 *
 * Un lote es una compra (purchase_records) con su saldo `remaining`. El stock
 * del material (ingQuantity) manda: lo que no está en ningún lote es stock
 * «sin lote» (saldos iniciales, ajustes, producción…).
 */

export interface LotState {
  id: string;
  code: string | null;
  /** YYYY-MM-DD o null si no vence. */
  expiration: string | null;
  /** Fecha de la compra, YYYY-MM-DD. */
  date: string;
  quantity: number;
  /** Lo que queda del lote; null = lote anterior a esta función (sin saldo aún). */
  remaining: number | null;
}

export interface LotPick {
  /** null = stock sin lote. */
  lotId: string | null;
  code: string | null;
  expiration: string | null;
  quantity: number;
}

const EPS = 0.0001;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Orden FEFO: vence primero; sin vencimiento al final; a igual fecha, la compra más vieja. */
export function fefoOrder(a: LotState, b: LotState): number {
  if (a.expiration !== b.expiration) {
    if (!a.expiration) return 1;
    if (!b.expiration) return -1;
    return a.expiration < b.expiration ? -1 : 1;
  }
  return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
}

export const isExpired = (lot: Pick<LotState, 'expiration'>, today: string) => !!lot.expiration && lot.expiration < today;

/**
 * Deja cada lote con su saldo y cuadra los saldos con el stock:
 * - Lotes sin saldo (anteriores a la función): el stock actual se reparte
 *   entre las compras de la más reciente a la más vieja (lo último que entró
 *   es lo que queda).
 * - Si los lotes suman más que el stock (salidas manuales, mermas, traslados
 *   que no pasan por lotes), el sobrante se descuenta en orden FEFO.
 * Devuelve los lotes con `remaining` numérico y los ids que cambiaron.
 */
export function normalizeLots(lots: LotState[], onHand: number): { lots: (LotState & { remaining: number })[]; changed: string[] } {
  const stock = Math.max(0, Number(onHand) || 0);
  const changed = new Set<string>();
  const out = lots.map((l) => ({ ...l, remaining: l.remaining === null ? null : Math.max(0, Number(l.remaining) || 0) })) as (LotState & { remaining: number })[];

  if (out.some((l) => (l.remaining as number | null) === null)) {
    let left = stock;
    const newestFirst = [...out].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    for (const l of newestFirst) {
      const v = r2(Math.min(Math.max(0, Number(l.quantity) || 0), left));
      left = r2(left - v);
      l.remaining = v;
      changed.add(l.id);
    }
  }

  let excess = r2(out.reduce((s, l) => s + l.remaining, 0) - stock);
  if (excess > EPS) {
    for (const l of [...out].sort(fefoOrder)) {
      if (excess <= EPS) break;
      const take = Math.min(l.remaining, excess);
      if (take <= EPS) continue;
      l.remaining = r2(l.remaining - take);
      excess = r2(excess - take);
      changed.add(l.id);
    }
  }
  return { lots: out, changed: [...changed] };
}

export interface FefoPlan {
  picks: LotPick[];
  /** Lote vencido que habría que vender (la venta se bloquea). */
  expired: LotState | null;
}

/**
 * Qué lotes salen para vender `quantity` (lotes ya normalizados):
 * el lote elegido (si hay), luego los vigentes por FEFO, luego el stock sin
 * lote y, solo si no alcanza, los vencidos (que bloquean la venta).
 */
export function planFefo(
  lots: (LotState & { remaining: number })[],
  onHand: number,
  quantity: number,
  today: string,
  preferredLotId?: string | null,
): FefoPlan {
  const want = Math.max(0, Number(quantity) || 0);
  const picks: LotPick[] = [];
  let left = want;
  let expired: LotState | null = null;
  const take = (lot: (LotState & { remaining: number }) | null, available: number) => {
    const q = r2(Math.min(available, left));
    if (q <= EPS) return;
    left = r2(left - q);
    const prev = picks.find((p) => p.lotId === (lot ? lot.id : null));
    if (prev) prev.quantity = r2(prev.quantity + q);
    else picks.push({ lotId: lot ? lot.id : null, code: lot?.code ?? null, expiration: lot?.expiration ?? null, quantity: q });
    if (lot && isExpired(lot, today) && !expired) expired = lot;
  };

  const usable = lots.filter((l) => l.remaining > EPS);
  const preferred = preferredLotId ? usable.find((l) => l.id === preferredLotId) : undefined;
  if (preferred) take(preferred, preferred.remaining);

  const rest = usable.filter((l) => l !== preferred);
  for (const l of rest.filter((l) => !isExpired(l, today)).sort(fefoOrder)) take(l, l.remaining);

  const inLots = usable.reduce((s, l) => s + l.remaining, 0);
  take(null, Math.max(0, r2((Number(onHand) || 0) - inLots)));

  for (const l of rest.filter((l) => isExpired(l, today)).sort(fefoOrder)) take(l, l.remaining);
  // Lo que falte (no debería: el stock ya se validó) sale como «sin lote»
  if (left > EPS) take(null, left);

  return { picks, expired };
}

/** Cómo se nombra un lote en textos (Kardex, comprobante). */
export function lotLabel(p: Pick<LotPick, 'code' | 'expiration'>): string {
  if (p.code) return p.code;
  if (p.expiration) return `vence ${p.expiration.slice(8, 10)}/${p.expiration.slice(5, 7)}/${p.expiration.slice(0, 4)}`;
  return 'sin N°';
}
