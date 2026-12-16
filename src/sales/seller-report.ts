/**
 * Ventas por vendedor: cuántas ventas, cuánto vendió (contado y crédito),
 * unidades, ticket promedio y utilidad. Las anuladas se cuentan aparte y las
 * ventas de antes de registrar vendedor quedan en «Sin vendedor».
 */

export const NO_SELLER = 'SIN_VENDEDOR';
export const NO_SELLER_NAME = 'Sin vendedor';

export interface SellerSaleLike {
  strSellerId?: string | null;
  strSellerName?: string | null;
  total: number | string | null;
  profit?: number | string | null;
  paymentType?: string | null;
  items?: { quantity?: number | string | null }[] | null;
  fltQuantity?: number | string | null;
  dtmVoidedAt?: Date | string | null;
  dtmCreationDate?: Date | string | null;
}

export interface SellerRow {
  sellerId: string;
  sellerName: string;
  count: number;
  total: number;
  creditTotal: number;
  units: number;
  profit: number;
  avgTicket: number;
  voidedCount: number;
  voidedTotal: number;
  share: number;
}

export interface SellerReport {
  rows: SellerRow[];
  totals: { count: number; total: number; units: number; profit: number; avgTicket: number; voidedCount: number; sellers: number };
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v: unknown) => Number(v) || 0;

/** Nombre limpio para mostrar (el id manda; el nombre puede venir vacío). */
export function sellerLabel(id: string | null | undefined, name: string | null | undefined): string {
  const n = String(name || '').trim();
  if (n) return n.slice(0, 150);
  return id ? 'Vendedor' : NO_SELLER_NAME;
}

/** Unidades de la venta: suma de los ítems o, en ventas viejas, la cantidad del encabezado. */
export function saleUnits(s: SellerSaleLike): number {
  if (Array.isArray(s.items) && s.items.length) return round2(s.items.reduce((a, i) => a + num(i?.quantity), 0));
  return round2(num(s.fltQuantity));
}

export function sellerReport(sales: SellerSaleLike[]): SellerReport {
  const map = new Map<string, SellerRow & { _last: number }>();
  for (const s of sales) {
    const id = s.strSellerId || NO_SELLER;
    const t = s.dtmCreationDate ? new Date(s.dtmCreationDate).getTime() || 0 : 0;
    let row = map.get(id);
    if (!row) {
      row = { sellerId: id, sellerName: sellerLabel(s.strSellerId, s.strSellerName), count: 0, total: 0, creditTotal: 0, units: 0, profit: 0, avgTicket: 0, voidedCount: 0, voidedTotal: 0, share: 0, _last: -1 };
      map.set(id, row);
    }
    // El nombre más reciente (si el usuario cambió su nombre)
    if (s.strSellerId && String(s.strSellerName || '').trim() && t >= row._last) {
      row.sellerName = sellerLabel(s.strSellerId, s.strSellerName);
      row._last = t;
    }
    const total = round2(num(s.total));
    if (s.dtmVoidedAt) {
      row.voidedCount++;
      row.voidedTotal = round2(row.voidedTotal + total);
      continue;
    }
    row.count++;
    row.total = round2(row.total + total);
    if (String(s.paymentType || '').toUpperCase() === 'CREDITO') row.creditTotal = round2(row.creditTotal + total);
    row.units = round2(row.units + saleUnits(s));
    row.profit = round2(row.profit + num(s.profit));
  }
  const grand = [...map.values()].reduce((a, r) => a + r.total, 0);
  const rows: SellerRow[] = [...map.values()].map(({ _last, ...r }) => ({
    ...r,
    avgTicket: r.count ? round2(r.total / r.count) : 0,
    share: grand > 0 ? Math.round((r.total / grand) * 1000) / 10 : 0,
  }));
  // Primero quien más vendió; «Sin vendedor» al final
  rows.sort((a, b) => (a.sellerId === NO_SELLER ? 1 : 0) - (b.sellerId === NO_SELLER ? 1 : 0) || b.total - a.total || a.sellerName.localeCompare(b.sellerName));
  const count = rows.reduce((a, r) => a + r.count, 0);
  const total = round2(grand);
  return {
    rows,
    totals: {
      count,
      total,
      units: round2(rows.reduce((a, r) => a + r.units, 0)),
      profit: round2(rows.reduce((a, r) => a + r.profit, 0)),
      avgTicket: count ? round2(total / count) : 0,
      voidedCount: rows.reduce((a, r) => a + r.voidedCount, 0),
      sellers: rows.filter((r) => r.sellerId !== NO_SELLER && r.count > 0).length,
    },
  };
}

/** Rango de fechas del reporte (YYYY-MM-DD); por defecto, el mes en curso de Colombia. */
export function reportRange(from?: string, to?: string, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  const ok = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(`${d}T00:00:00Z`).getTime());
  let f = ok(from) ? from! : `${today.slice(0, 8)}01`;
  let t = ok(to) ? to! : today;
  if (f > t) [f, t] = [t, f];
  return { from: f, to: t };
}
