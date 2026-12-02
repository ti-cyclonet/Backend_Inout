import { Injectable, Logger } from '@nestjs/common';
import { CommissionTier, commissionFor, feeFromTiers } from './mercadopago.config';

const CACHE_MS = 10 * 60 * 1000;
const MISS_CACHE_MS = 60 * 1000;

/** 'YYYY-MM' en hora de Colombia (UTC-5, sin horario de verano). */
export function currentPeriod(now = new Date()): string {
  const bogota = new Date(now.getTime() - 5 * 60 * 60 * 1000);
  return `${bogota.getUTCFullYear()}-${String(bogota.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Comisión de CycloNet en los pagos en línea (marketplace_fee). La configura
 * el administrador en Authoriza (Configuración → Comisiones, InOut ·
 * Pasarela de pagos) por periodo. Si Authoriza no responde, se usa el
 * porcentaje de respaldo (ONLINE_PAYMENTS_COMMISSION_PERCENT, 1 % por defecto).
 */
@Injectable()
export class PlatformCommissionSource {
  private readonly logger = new Logger(PlatformCommissionSource.name);
  private readonly authorizaUrl = (process.env.AUTHORIZA_API_URL || 'http://localhost:3000').replace(/\/+$/, '');
  private cache: { period: string; at: number; tiers: CommissionTier[] | null } | null = null;

  /** Tramos del esquema vigente este mes, o null si no se pudieron leer. */
  async tiers(): Promise<CommissionTier[] | null> {
    const period = currentPeriod();
    const c = this.cache;
    if (c && c.period === period && Date.now() - c.at < (c.tiers ? CACHE_MS : MISS_CACHE_MS)) return c.tiers;

    let tiers: CommissionTier[] | null = null;
    try {
      const q = new URLSearchParams({ application: 'INOUT', period }).toString();
      const res = await fetch(`${this.authorizaUrl}/api/commission-schemes/internal/active?${q}`, {
        headers: { 'x-internal-key': process.env.INTERNAL_API_KEY || '' },
        signal: AbortSignal.timeout(5_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const scheme: any = await res.json();
      tiers = Array.isArray(scheme?.tiers) && scheme.tiers.length ? scheme.tiers : null;
    } catch (err: any) {
      this.logger.warn(`No se pudo leer la comisión de la pasarela en Authoriza; se usa el respaldo. ${err.message}`);
    }
    this.cache = { period, at: Date.now(), tiers };
    return tiers;
  }

  /** marketplace_fee de un pago, en pesos enteros. */
  async fee(amount: number, fallbackPercent: number): Promise<number> {
    const tiers = await this.tiers();
    const calc = tiers ? feeFromTiers(amount, tiers) : null;
    return calc ? calc.fee : commissionFor(amount, fallbackPercent);
  }

  /** Porcentaje que se muestra al negocio (el del primer tramo DEFAULT vigente). */
  async percent(fallbackPercent: number): Promise<number> {
    const tiers = await this.tiers();
    const tier = tiers?.filter((t) => t.planKey === 'DEFAULT').sort((a, b) => a.minAmount - b.minAmount)[0];
    return tier ? tier.ratePercent : fallbackPercent;
  }
}
