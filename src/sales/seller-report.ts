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
  tax?: number | string | null;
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
  /** Base de la comisión: lo vendido sin IVA/INC (sin anuladas). */
  commissionBase: number;
  /** null = no se muestra a quien consulta (solo ve la suya). */
  commissionPercent: number | null;
  commission: number | null;
  /** Meta del período (meta mensual × meses completos); null si no aplica. */
  goal: number | null;
  /** Avance de la meta en % (puede pasar de 100). */
  goalProgress: number | null;
}

export interface SellerReport {
  rows: SellerRow[];
  totals: {
    count: number; total: number; units: number; profit: number | null; avgTicket: number; voidedCount: number; sellers: number;
    commission: number | null;
    /** Meta del negocio en el período y su avance. */
    goal: number | null;
    goalProgress: number | null;
  };
  /** Meses completos que cubre el período (0 = las metas no aplican). */
  goalMonths: number;
}

export interface SellerSettingLike { sellerId: string; sellerName?: string | null; commissionPercent?: number | string | null; monthlyGoal?: number | string | null }

/** Fila de la meta del negocio (no es un vendedor). */
export const BUSINESS_GOAL = 'NEGOCIO';
export const MAX_COMMISSION = 50;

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

export function sellerReport(sales: SellerSaleLike[], opts: { settings?: SellerSettingLike[]; goalMonths?: number } = {}): SellerReport {
  const settings = new Map((opts.settings || []).map((x) => [x.sellerId, x]));
  const months = Math.max(0, Math.floor(opts.goalMonths || 0));
  const map = new Map<string, SellerRow & { _last: number }>();
  for (const s of sales) {
    const id = s.strSellerId || NO_SELLER;
    const t = s.dtmCreationDate ? new Date(s.dtmCreationDate).getTime() || 0 : 0;
    let row = map.get(id);
    if (!row) {
      row = { sellerId: id, sellerName: sellerLabel(s.strSellerId, s.strSellerName), count: 0, total: 0, creditTotal: 0, units: 0, profit: 0, avgTicket: 0, voidedCount: 0, voidedTotal: 0, share: 0,
        commissionBase: 0, commissionPercent: 0, commission: 0, goal: null, goalProgress: null, _last: -1 };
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
    row.commissionBase = round2(row.commissionBase + Math.max(0, total - round2(num(s.tax))));
  }
  const grand = [...map.values()].reduce((a, r) => a + r.total, 0);
  const rows: SellerRow[] = [...map.values()].map(({ _last, ...r }) => {
    const cfg = r.sellerId === NO_SELLER ? undefined : settings.get(r.sellerId);
    const pct = clampPct(cfg?.commissionPercent);
    const goal = months && num(cfg?.monthlyGoal) > 0 ? round2(num(cfg?.monthlyGoal) * months) : null;
    return {
      ...r,
      avgTicket: r.count ? round2(r.total / r.count) : 0,
      share: grand > 0 ? Math.round((r.total / grand) * 1000) / 10 : 0,
      commissionPercent: pct,
      commission: round2((r.commissionBase * pct) / 100),
      goal,
      goalProgress: goal ? progress(r.total, goal) : null,
    };
  });
  // Vendedores con meta que aún no venden en el período (para ver su avance en 0)
  if (months) {
    for (const cfg of settings.values()) {
      if (cfg.sellerId === BUSINESS_GOAL || map.has(cfg.sellerId) || !(num(cfg.monthlyGoal) > 0)) continue;
      const goal = round2(num(cfg.monthlyGoal) * months);
      rows.push({ sellerId: cfg.sellerId, sellerName: sellerLabel(cfg.sellerId, cfg.sellerName), count: 0, total: 0, creditTotal: 0, units: 0, profit: 0, avgTicket: 0,
        voidedCount: 0, voidedTotal: 0, share: 0, commissionBase: 0, commissionPercent: clampPct(cfg.commissionPercent), commission: 0, goal, goalProgress: 0 });
    }
  }
  // Primero quien más vendió; «Sin vendedor» al final
  rows.sort((a, b) => (a.sellerId === NO_SELLER ? 1 : 0) - (b.sellerId === NO_SELLER ? 1 : 0) || b.total - a.total || a.sellerName.localeCompare(b.sellerName));
  const count = rows.reduce((a, r) => a + r.count, 0);
  const total = round2(grand);
  const bizCfg = settings.get(BUSINESS_GOAL);
  const bizGoal = months && num(bizCfg?.monthlyGoal) > 0 ? round2(num(bizCfg?.monthlyGoal) * months) : null;
  return {
    goalMonths: months,
    rows,
    totals: {
      commission: round2(rows.reduce((a, r) => a + (r.commission || 0), 0)),
      goal: bizGoal,
      goalProgress: bizGoal ? progress(total, bizGoal) : null,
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

function clampPct(v: unknown): number {
  const n = Number(v) || 0;
  return Math.min(MAX_COMMISSION, Math.max(0, Math.round(n * 100) / 100));
}

function progress(value: number, goal: number): number {
  return goal > 0 ? Math.round((value / goal) * 1000) / 10 : 0;
}

/**
 * Meses completos del período para comparar con la meta mensual: el mes en
 * curso (del 1 a hoy) cuenta como 1; un rango del 1 de un mes al último día de
 * otro cuenta todos los meses. Cualquier otro rango (p. ej. «Hoy») no aplica.
 */
export function goalMonths(from: string, to: string, today: string): number {
  if (!/^\d{4}-\d{2}-01$/.test(from) || to < from) return 0;
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const span = (ty - fy) * 12 + (tm - fm) + 1;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  if (td === lastDay) return span;
  // Mes en curso, hasta hoy
  if (to === today && span === 1) return 1;
  return 0;
}

/**
 * Lo que ve cada quien: el administrador, todo; los demás no reciben la
 * utilidad, ni la comisión ni la meta de otros vendedores (solo las suyas).
 */
export function reportForViewer(r: SellerReport, viewerId: string | null, isAdmin: boolean): SellerReport {
  if (isAdmin) return r;
  return {
    ...r,
    rows: r.rows.map((x) => {
      const own = !!viewerId && x.sellerId === viewerId;
      return { ...x, profit: null as any, commissionBase: own ? x.commissionBase : (null as any), commissionPercent: own ? x.commissionPercent : null,
        commission: own ? x.commission : null, goal: own ? x.goal : null, goalProgress: own ? x.goalProgress : null };
    }),
    totals: { ...r.totals, profit: null, commission: null },
  };
}

/** Valida una configuración de vendedor; devuelve el error o null. */
export function sellerSettingError(v: { commissionPercent?: unknown; monthlyGoal?: unknown }): string | null {
  const pct = Number(v.commissionPercent ?? 0);
  if (!Number.isFinite(pct) || pct < 0 || pct > MAX_COMMISSION) return `La comisión debe estar entre 0 y ${MAX_COMMISSION} %.`;
  if (v.monthlyGoal !== null && v.monthlyGoal !== undefined && v.monthlyGoal !== '') {
    const g = Number(v.monthlyGoal);
    if (!Number.isFinite(g) || g < 0 || g > 1e12) return 'La meta debe ser un valor positivo.';
  }
  return null;
}
