import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { effectiveMargin, priceWithMargin } from '../common/pricing-margin';

/** Valor de un parámetro Sí/No (dataType 'boolean'): "SI", "Sí", "true", "1"… */
export function parseBooleanParam(value: unknown): boolean {
  const v = String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  return ['si', 's', 'true', '1', 'yes', 'y'].includes(v);
}

/** % de impuesto del período: el INC (restaurantes) manda sobre el IVA; sin parámetros, 0. */
export function effectiveTaxPercent(params: Record<string, any>): number {
  const inc = Number(params?.INC_PORCENTAJE || 0);
  return inc > 0 ? inc : Number(params?.IVA_PORCENTAJE || 0);
}

/** Impuesto sobre un subtotal con los parámetros del período, redondeado al centavo. */
export function taxOn(subtotal: number, params: Record<string, any>): number {
  return Math.round((Number(subtotal) || 0) * effectiveTaxPercent(params)) / 100;
}

/** Cuánto se cachea el valor del plan (cambia solo al cambiar de plan). */
const PLAN_COST_TTL_MS = 10 * 60 * 1000;

/**
 * Servicio que obtiene los parámetros comerciales configurados
 * por el tenant en su período activo.
 * 
 * Parámetros disponibles:
 * - IVA_PORCENTAJE: % de IVA (default 0)
 * - PORCENTAJE_GANANCIA: % de margen de ganancia (default 0). Es el margen del
 *   período: cada categoría, producto o material de reventa puede tener el suyo
 * - MARGEN_MINIMO: % mínimo sobre el costo por debajo del cual no se puede vender
 *   (default 0 = no vender bajo costo)
 * - PORCENTAJE_DESCUENTO_MAX: % máximo de descuento (default 100)
 * - PORCENTAJE_DESCUENTO: % de descuento que se aplica automáticamente a las ventas (default 0)
 * - PENALIZACION_MORA: % de penalización por mora (default 0)
 * - INTERES_CREDITO: % de interés mensual para ventas a crédito (default 0)
 * - PUNTOS_POR_COMPRA: puntos por cada compra (default 10)
 * - PUNTOS_POR_PESO: puntos por cada $X gastado (default 10000)
 * - DIAS_VIGENCIA_COTIZACION: días de vigencia de cotización (default 15)
 * - INCLUIR_PLAN_INOUT (Sí/No): suma el valor mensual del plan pago de InOut
 *   a los costos indirectos del costeo (default No)
 * - VALOR_UVT: valor de la UVT del año; pasa a pesos las bases mínimas de las retenciones (default 0)
 * - RETENCION_FUENTE / RETENCION_ICA: tarifa general (%) de las retenciones con «tarifa del período» (default 0)
 */
@Injectable()
export class BusinessParamsService {
  private readonly logger = new Logger(BusinessParamsService.name);
  private readonly authorizaUrl: string;

  // Valores por defecto cuando no hay parámetro configurado
  private readonly defaults: Record<string, any> = {
    IVA_PORCENTAJE: 0,
    IVA_PORCENTAJE_REDUCIDO: 0,
    INC_PORCENTAJE: 0,
    PORCENTAJE_GANANCIA: 0,
    MARGEN_MINIMO: 0,
    PORCENTAJE_DESCUENTO_MAX: 100,
    PORCENTAJE_DESCUENTO: 0,
    PENALIZACION_MORA: 0,
    INTERES_CREDITO: 0,
    PUNTOS_POR_COMPRA: 10,
    PUNTOS_POR_PESO: 10000,
    DIAS_VIGENCIA_COTIZACION: 15,
    INCLUIR_PLAN_INOUT: false,
    // Retenciones: 0 = no configurado en el período
    VALOR_UVT: 0,
    RETENCION_FUENTE: 0,
    RETENCION_ICA: 0,
  };

  /** Valor mensual del plan de InOut por tenant (Authoriza), con caché corta. */
  private readonly planCostCache = new Map<string, { value: { monthlyValue: number; packageName: string | null }; until: number }>();

  constructor(private configService: ConfigService) {
    this.authorizaUrl = this.configService.get<string>('AUTHORIZA_API_URL') || 'http://localhost:3000';
  }

  /**
   * Obtiene todos los parámetros configurados para un tenant en su período activo.
   * Retorna un mapa code → value (numérico o string según el tipo).
   */
  async getParams(tenantId: string): Promise<Record<string, any>> {
    try {
      // 1. Get active period for tenant
      const periodResponse = await fetch(`${this.authorizaUrl}/api/periods/active/tenant/${tenantId}`);
      if (!periodResponse.ok) {
        return { ...this.defaults };
      }

      const period = await periodResponse.json();
      if (!period || !period.id) {
        return { ...this.defaults };
      }

      // 2. Get parameters for that period
      const paramsResponse = await fetch(`${this.authorizaUrl}/api/customer-parameters-periods/period/${period.id}`);
      if (!paramsResponse.ok) {
        return { ...this.defaults };
      }

      const params = await paramsResponse.json();
      const result: Record<string, any> = { ...this.defaults };

      for (const param of params) {
        const code = param.customerParameter?.code || param.code;
        const status = (param.status || '').toUpperCase();
        if (!code || status !== 'ACTIVE') continue;

        const dataType = param.customerParameter?.dataType || 'number';
        if (dataType === 'string') {
          result[code] = param.value || '';
        } else if (dataType === 'boolean') {
          result[code] = parseBooleanParam(param.value);
        } else {
          const value = parseFloat(param.value?.toString() || '0');
          if (!isNaN(value)) {
            result[code] = value;
          }
        }
      }

      return result;
    } catch (error) {
      this.logger.warn(`Error obteniendo parámetros para tenant ${tenantId}: ${error.message}`);
      return { ...this.defaults };
    }
  }

  /**
   * Obtiene un parámetro específico por código.
   */
  async getParam(tenantId: string, code: string): Promise<number> {
    const params = await this.getParams(tenantId);
    return params[code] ?? this.defaults[code] ?? 0;
  }

  /**
   * Calcula el impuesto sobre un monto.
   * Si INC está configurado, usa INC (restaurantes). Si no, usa IVA.
   * Retorna { tax, taxType, taxPercent }
   */
  async calculateTax(tenantId: string, subtotal: number): Promise<number> {
    return taxOn(subtotal, await this.getParams(tenantId));
  }

  /**
   * Returns the effective tax info (type + percent).
   */
  async getTaxInfo(tenantId: string): Promise<{ taxType: 'IVA' | 'INC' | 'NONE'; percent: number }> {
    const params = await this.getParams(tenantId);
    const inc = Number(params['INC_PORCENTAJE'] || 0);
    const iva = Number(params['IVA_PORCENTAJE'] || 0);
    if (inc > 0) return { taxType: 'INC', percent: inc };
    if (iva > 0) return { taxType: 'IVA', percent: iva };
    return { taxType: 'NONE', percent: 0 };
  }

  /**
   * Precio de venta sugerido: costo + margen. El margen es el del producto si
   * lo tiene; si no, el de su categoría; si no, el del período.
   */
  async calculateSuggestedPrice(tenantId: string, cost: number, levels: { item?: number | null; category?: number | null } = {}): Promise<number> {
    const period = await this.getParam(tenantId, 'PORCENTAJE_GANANCIA');
    return priceWithMargin(cost, effectiveMargin({ item: levels.item, category: levels.category, period }).percent);
  }

  /**
   * Valida que un descuento no exceda el máximo permitido.
   */
  async validateDiscount(tenantId: string, discountPercent: number): Promise<{ valid: boolean; maxAllowed: number }> {
    const maxDiscount = await this.getParam(tenantId, 'PORCENTAJE_DESCUENTO_MAX');
    return {
      valid: discountPercent <= maxDiscount,
      maxAllowed: maxDiscount,
    };
  }

  /**
   * Calcula el descuento automático del periodo activo (PORCENTAJE_DESCUENTO),
   * limitado por PORCENTAJE_DESCUENTO_MAX. Retorna el monto a restar del subtotal.
   */
  async calculateAutoDiscount(tenantId: string, subtotal: number): Promise<number> {
    const params = await this.getParams(tenantId);
    const configuredPercent = Number(params.PORCENTAJE_DESCUENTO || 0);
    const maxPercent = Number(params.PORCENTAJE_DESCUENTO_MAX ?? 100);
    const effectivePercent = Math.min(configuredPercent, maxPercent);
    if (effectivePercent <= 0) return 0;
    return subtotal * (effectivePercent / 100);
  }

  /**
   * Calcula los puntos de fidelidad para una compra.
   */
  async calculateLoyaltyPoints(tenantId: string, totalAmount: number): Promise<number> {
    const params = await this.getParams(tenantId);
    const pointsPerPurchase = params.PUNTOS_POR_COMPRA || 10;
    const pointsPerWeight = params.PUNTOS_POR_PESO || 10000;

    // Puntos por la compra + puntos por monto
    const amountPoints = pointsPerWeight > 0 ? Math.floor(totalAmount / pointsPerWeight) : 0;
    return pointsPerPurchase + amountPoints;
  }

  /**
   * Calcula el interés de crédito sobre un monto por X días.
   */
  async calculateCreditInterest(tenantId: string, amount: number, days: number): Promise<number> {
    const monthlyRate = await this.getParam(tenantId, 'INTERES_CREDITO');
    const dailyRate = monthlyRate / 30;
    return amount * (dailyRate / 100) * days;
  }

  /**
   * Calcula la penalización por mora.
   */
  async calculateLatePenalty(tenantId: string, amount: number, daysLate: number): Promise<number> {
    const penaltyRate = await this.getParam(tenantId, 'PENALIZACION_MORA');
    return amount * (penaltyRate / 100) * daysLate;
  }

  /**
   * Obtiene los días de vigencia de cotización.
   */
  async getQuoteValidityDays(tenantId: string): Promise<number> {
    return this.getParam(tenantId, 'DIAS_VIGENCIA_COTIZACION');
  }

  /**
   * Valor mensual del plan de InOut del tenant (Authoriza, endpoint interno con
   * x-internal-key: es información comercial). Plan gratuito o sin contrato → 0.
   * Si Authoriza no responde, devuelve null (el costeo sigue sin ese rubro).
   */
  async getInoutPlanMonthlyCost(tenantId: string): Promise<{ monthlyValue: number; packageName: string | null } | null> {
    const cached = this.planCostCache.get(tenantId);
    if (cached && cached.until > Date.now()) return cached.value;
    try {
      const res = await fetch(
        `${this.authorizaUrl}/api/contracts/tenant/${encodeURIComponent(tenantId)}/plan-cost?application=InOut`,
        { headers: { 'x-internal-key': process.env.INTERNAL_API_KEY || '' }, signal: AbortSignal.timeout(5000) },
      );
      if (!res.ok) throw new Error(`Authoriza respondió ${res.status}`);
      const data: any = await res.json();
      const value = { monthlyValue: Math.max(0, Number(data?.monthlyValue) || 0), packageName: data?.packageName ?? null };
      if (this.planCostCache.size > 5000) this.planCostCache.clear();
      this.planCostCache.set(tenantId, { value, until: Date.now() + PLAN_COST_TTL_MS });
      return value;
    } catch (error) {
      this.logger.warn(`No se pudo obtener el valor del plan de InOut para ${tenantId}: ${error.message}`);
      return null;
    }
  }

  /**
   * Calcula el total de costos indirectos mensuales (overhead).
   * Suma: arriendo + agua + energía + gas + internet + nómina y, si el negocio
   * lo decide (INCLUIR_PLAN_INOUT = Sí), el valor mensual de su plan de InOut.
   * Estos costos se distribuyen entre las unidades producidas en el mes.
   */
  async getMonthlyOverhead(tenantId: string): Promise<{
    total: number;
    breakdown: {
      arriendo: number;
      agua: number;
      energia: number;
      gas: number;
      internet: number;
      nomina: number;
      planInout: number;
    };
    /** El negocio decidió incluir su plan de InOut en el costeo. */
    includesInoutPlan: boolean;
    /** Nombre del plan incluido (null si no se incluye o no se pudo consultar). */
    inoutPlanName: string | null;
    /** Se pidió incluir el plan pero Authoriza no respondió: el total va sin él. */
    inoutPlanUnavailable?: boolean;
  }> {
    const params = await this.getParams(tenantId);
    const includesInoutPlan = parseBooleanParam(params['INCLUIR_PLAN_INOUT']);
    const plan = includesInoutPlan ? await this.getInoutPlanMonthlyCost(tenantId) : null;
    const breakdown = {
      arriendo: Number(params['COSTO_ARRIENDO'] || 0),
      agua: Number(params['COSTO_AGUA'] || 0),
      energia: Number(params['COSTO_ENERGIA'] || 0),
      gas: Number(params['COSTO_GAS'] || 0),
      internet: Number(params['COSTO_INTERNET'] || 0),
      nomina: Number(params['COSTO_NOMINA'] || 0),
      planInout: plan?.monthlyValue || 0,
    };
    const total = breakdown.arriendo + breakdown.agua + breakdown.energia
      + breakdown.gas + breakdown.internet + breakdown.nomina + breakdown.planInout;
    return {
      total,
      breakdown,
      includesInoutPlan,
      inoutPlanName: plan?.packageName ?? null,
      ...(includesInoutPlan && !plan ? { inoutPlanUnavailable: true } : {}),
    };
  }
}
