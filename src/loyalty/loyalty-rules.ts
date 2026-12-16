/** Reglas del programa de puntos (sin base de datos, para probarlas solas). */

export interface LoyaltyRules {
  enabled: boolean;
  pesosPerPoint: number;
  pointsPerPurchase: number;
  pointValue: number;
  minRedeem: number;
  expiryMonths: number;
}

export const DEFAULT_LOYALTY: LoyaltyRules = { enabled: false, pesosPerPoint: 1000, pointsPerPurchase: 0, pointValue: 10, minRedeem: 100, expiryMonths: 12 };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Normaliza lo guardado (decimales vienen como texto de Postgres). */
export function loyaltyRules(row?: Partial<Record<keyof LoyaltyRules, unknown>> | null): LoyaltyRules {
  if (!row) return { ...DEFAULT_LOYALTY };
  return {
    enabled: !!row.enabled,
    pesosPerPoint: Number(row.pesosPerPoint) || DEFAULT_LOYALTY.pesosPerPoint,
    pointsPerPurchase: Math.max(0, Math.floor(Number(row.pointsPerPurchase) || 0)),
    pointValue: Number(row.pointValue) || DEFAULT_LOYALTY.pointValue,
    minRedeem: Math.max(1, Math.floor(Number(row.minRedeem) || 1)),
    expiryMonths: Math.max(0, Math.floor(Number(row.expiryMonths) || 0)),
  };
}

/** Valida la configuración; devuelve el error o null. */
export function loyaltySettingsError(v: Partial<Record<keyof LoyaltyRules, unknown>>): string | null {
  const n = (k: keyof LoyaltyRules) => (v[k] === undefined ? null : Number(v[k]));
  const ppp = n('pesosPerPoint'), pv = n('pointValue'), extra = n('pointsPerPurchase'), min = n('minRedeem'), exp = n('expiryMonths');
  if (ppp !== null && (!Number.isFinite(ppp) || ppp < 1 || ppp > 10_000_000)) return 'Los pesos por punto deben ser un valor entre 1 y 10.000.000.';
  if (pv !== null && (!Number.isFinite(pv) || pv <= 0 || pv > 1_000_000)) return 'El valor del punto debe ser mayor a cero.';
  if (extra !== null && (!Number.isInteger(extra) || extra < 0 || extra > 100_000)) return 'Los puntos por compra deben ser un número entero de 0 en adelante.';
  if (min !== null && (!Number.isInteger(min) || min < 1 || min > 10_000_000)) return 'El mínimo para redimir debe ser un número entero mayor a cero.';
  if (exp !== null && (!Number.isInteger(exp) || exp < 0 || exp > 120)) return 'El vencimiento va de 0 (no vencen) a 120 meses.';
  // Devolver más del 50 % de cada compra en puntos casi siempre es un error de digitación
  const rules = loyaltyRules({ ...DEFAULT_LOYALTY, ...(v as any) });
  if (rules.pointValue / rules.pesosPerPoint > 0.5) return 'Con esos valores devolverías más del 50 % de cada compra en puntos. Revisa los pesos por punto y el valor del punto.';
  return null;
}

/** % de cada compra que vuelve al cliente en puntos. */
export function cashbackPercent(r: LoyaltyRules): number {
  return Math.round((r.pointValue / r.pesosPerPoint) * 10000) / 100;
}

/** Puntos que gana una compra pagada con `base` pesos (sin contar lo pagado con puntos). */
export function pointsEarned(base: number, r: LoyaltyRules): number {
  if (!r.enabled || !(base > 0)) return 0;
  return Math.floor(base / r.pesosPerPoint) + r.pointsPerPurchase;
}

/** Valor en pesos de unos puntos. */
export function pointsValue(points: number, r: LoyaltyRules): number {
  return round2(Math.max(0, points) * r.pointValue);
}

/** Máximo de puntos redimibles en una venta de `total` con este saldo. */
export function maxRedeemable(balance: number, total: number, r: LoyaltyRules): number {
  if (!r.enabled || balance < r.minRedeem) return 0;
  return Math.max(0, Math.min(balance, Math.floor(round2(total) / r.pointValue)));
}

/** Valida una redención; devuelve el error o null. */
export function redemptionError(points: number, balance: number, total: number, r: LoyaltyRules): string | null {
  if (!r.enabled) return 'El programa de puntos no está activo.';
  if (!Number.isInteger(points) || points <= 0) return 'Los puntos a redimir deben ser un número entero mayor a cero.';
  if (points > balance) return `El cliente tiene ${balance} puntos; no alcanza para redimir ${points}.`;
  if (points < r.minRedeem) return `Se pueden redimir desde ${r.minRedeem} puntos.`;
  if (pointsValue(points, r) > round2(total)) return `Con ${points} puntos ($${pointsValue(points, r)}) superas el total de la venta. El máximo es ${maxRedeemable(balance, total, r)} puntos.`;
  return null;
}

/** Fecha en que vence el saldo (sin compras desde la última actividad), o null si no vence. */
export function expiresAt(lastActivityAt: Date | string | null | undefined, r: LoyaltyRules): Date | null {
  if (!r.expiryMonths || !lastActivityAt) return null;
  const d = new Date(lastActivityAt);
  if (isNaN(d.getTime())) return null;
  const e = new Date(d);
  e.setMonth(e.getMonth() + r.expiryMonths);
  return e;
}

export function isExpired(lastActivityAt: Date | string | null | undefined, r: LoyaltyRules, now = new Date()): boolean {
  const e = expiresAt(lastActivityAt, r);
  return !!e && e.getTime() <= now.getTime();
}

/** Puntos a quitar al anular una venta: lo ganado, sin dejar el saldo en negativo. */
export function reverseEarnPoints(earned: number, balance: number): number {
  return Math.max(0, Math.min(earned, balance));
}

export const MOVEMENT_LABELS: Record<string, string> = {
  EARN: 'Ganados', REDEEM: 'Redimidos', REVERSE_EARN: 'Reversados (venta anulada)', REFUND_REDEEM: 'Devueltos (venta anulada)', ADJUST: 'Ajuste', EXPIRE: 'Vencidos',
};
