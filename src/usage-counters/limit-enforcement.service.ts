import {
  Injectable,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { UsageCounter } from './entities/usage-counter.entity';
import { ALL_VARIABLE_NAMES, FEATURE_LABELS, VARIABLE_DISPLAY_NAMES } from './constants/resource-variable-map';
import { TRIAL_EXPIRED, isTrialLocked } from './trial-lock';
import { onpremLicense } from '../onprem-license/onprem-license';
import { limitsFromLicense } from '../onprem-license/license-limits';

export const TRIAL_EXPIRED_MESSAGE = 'El periodo de prueba de InOut terminó. Para seguir, el administrador de la cuenta debe elegir un plan en Mi plan.';
export const STORE_PAUSED_MESSAGE = 'Esta tienda no está recibiendo pedidos por ahora.';

interface TenantLimitsResponse {
  contractId: string;
  packageName: string;
  isBillable: boolean;
  startDate: string | null;
  endDate: string | null;
  /** Cambio de plan pedido y aún sin activar (Authoriza). */
  pendingUpgrade?: boolean;
  /** Sector del contrato (tipo de negocio); 'general' si Authoriza no lo informa. */
  businessSector?: string;
  limits: {
    variableName: string;
    displayName: string;
    maxValue: number;
    targetApplication: string;
    /** 'quantity' (cantidad) o 'feature' (función encendida con 1). */
    limitType?: string;
  }[];
}

interface CacheEntry {
  data: TenantLimitsResponse;
  expiry: number;
}

@Injectable()
export class LimitEnforcementService {
  private readonly logger = new Logger('LimitEnforcementService');
  private readonly limitsCache = new Map<string, CacheEntry>();
  private readonly CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
  private readonly authorizaApiUrl: string;

  constructor(
    @InjectRepository(UsageCounter)
    private readonly usageCounterRepository: Repository<UsageCounter>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {
    this.authorizaApiUrl =
      this.configService.get<string>('AUTHORIZA_API_URL') ||
      'http://localhost:3000';
  }

  /**
   * Fetch limits for a tenant from Backend_Authoriza.
   * Results are cached in memory with a 5-minute TTL.
   */
  async fetchLimits(tenantId: string): Promise<TenantLimitsResponse> {
    // InOut en sitio: el plan sale de la licencia firmada, no de Authoriza.
    if (onpremLicense.isOnprem()) return this.fetchOnpremLimits(tenantId);

    const cached = this.limitsCache.get(tenantId);
    if (cached && cached.expiry > Date.now()) {
      return cached.data;
    }

    try {
      const url = `${this.authorizaApiUrl}/api/contracts/tenant/${tenantId}/limits?application=Inout`;
      const response = await firstValueFrom(
        this.httpService.get<TenantLimitsResponse>(url),
      );
      const data = response.data;

      this.limitsCache.set(tenantId, {
        data,
        expiry: Date.now() + this.CACHE_TTL_MS,
      });

      return data;
    } catch (error) {
      // If Authoriza returns 404 (no active contract), propagate as forbidden
      if (error?.response?.status === 404) {
        throw new ForbiddenException({
          error: 'CONTRACT_INACTIVE',
          message:
            'No se encontró un contrato activo para este tenant',
        });
      }
      this.logger.error(
        `Error fetching limits for tenant ${tenantId}: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'No se pudieron obtener los límites del paquete. Intente más tarde.',
      );
    }
  }

  /**
   * InOut en sitio: sector, funciones y cantidades de la licencia. De Authoriza
   * local solo se toma el contrato (id y fechas) si responde; si no, se sigue
   * con la licencia. Sin licencia válida no hay plan (el guard ya bloquea).
   */
  private async fetchOnpremLimits(tenantId: string): Promise<TenantLimitsResponse> {
    const state = onpremLicense.state();
    if (!state.valid || !state.license) {
      throw new ForbiddenException({ error: state.code, message: state.message });
    }
    const cached = this.limitsCache.get(tenantId);
    let base: Partial<TenantLimitsResponse> | null = cached && cached.expiry > Date.now() ? cached.data : null;
    if (!base) {
      try {
        const url = `${this.authorizaApiUrl}/api/contracts/tenant/${tenantId}/limits?application=Inout`;
        base = (await firstValueFrom(this.httpService.get<TenantLimitsResponse>(url))).data;
        this.limitsCache.set(tenantId, { data: base as TenantLimitsResponse, expiry: Date.now() + this.CACHE_TTL_MS });
      } catch (error) {
        this.logger.warn(`Authoriza local no respondió los datos del contrato de ${tenantId}: ${error.message}`);
      }
    }
    return limitsFromLicense<TenantLimitsResponse>(state.license, base);
  }

  /**
   * Initialize all 8 counters for a tenant with value 0 if they don't exist.
   */
  async initializeCounters(tenantId: string): Promise<void> {
    for (const variableName of ALL_VARIABLE_NAMES) {
      const existing = await this.usageCounterRepository.findOne({
        where: { tenantId, variableName },
      });
      if (!existing) {
        const counter = this.usageCounterRepository.create({
          tenantId,
          variableName,
          currentCount: 0,
        });
        await this.usageCounterRepository.save(counter);
      }
    }
  }

  /**
   * Validate that the tenant has not exceeded the limit for the given variable,
   * and atomically increment the counter within a transaction.
   */
  async validateAndIncrement(
    tenantId: string,
    variableName: string,
  ): Promise<void> {
    // 1. Fetch limits from Authoriza (cached)
    const limitsResponse = await this.fetchLimits(tenantId);

    const limitDef = limitsResponse.limits.find(
      (l) => l.variableName === variableName,
    );

    // If no limit defined for this variable, allow the operation
    if (!limitDef) {
      return;
    }

    const maxValue = limitDef.maxValue;

    // 2. Atomic check + increment inside a transaction
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Ensure counter exists
      const existingCounter = await queryRunner.manager.findOne(UsageCounter, {
        where: { tenantId, variableName },
      });

      if (!existingCounter) {
        // Initialize this counter
        const newCounter = queryRunner.manager.create(UsageCounter, {
          tenantId,
          variableName,
          currentCount: 0,
        });
        await queryRunner.manager.save(newCounter);
      }

      // SELECT ... FOR UPDATE to lock the row
      const result = await queryRunner.query(
        `SELECT "currentCount" FROM manufacturing.usage_counters
         WHERE "tenantId" = $1 AND "variableName" = $2
         FOR UPDATE`,
        [tenantId, variableName],
      );

      const currentCount = result[0]?.currentCount ?? 0;

      if (currentCount >= maxValue) {
        throw new ForbiddenException({
          error: 'LIMIT_REACHED',
          resource:
            VARIABLE_DISPLAY_NAMES[variableName] || variableName,
          limit: maxValue,
          currentCount,
        });
      }

      // Increment
      await queryRunner.query(
        `UPDATE manufacturing.usage_counters
         SET "currentCount" = "currentCount" + 1, "updatedAt" = NOW()
         WHERE "tenantId" = $1 AND "variableName" = $2`,
        [tenantId, variableName],
      );

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Decrement the counter for a given tenant and variable.
   * If the counter would go below 0, it is set to 0.
   */
  /**
   * Límite contra un conteo real (ej. bodegas activas): sin contador que se
   * desfase con los registros que ya existían.
   */
  async assertBelowLimit(tenantId: string, variableName: string, currentCount: number): Promise<void> {
    let limits: TenantLimitsResponse;
    try { limits = await this.fetchLimits(tenantId); } catch { return; }
    const def = limits.limits.find((l) => l.variableName === variableName);
    if (!def || currentCount < def.maxValue) return;
    throw new ForbiddenException({
      error: 'LIMIT_REACHED',
      resource: VARIABLE_DISPLAY_NAMES[variableName] || variableName,
      limit: def.maxValue,
      currentCount,
    });
  }

  /** Deja el contador en un valor (para Consumos, cuando se cuenta lo real). */
  async setCount(tenantId: string, variableName: string, count: number): Promise<void> {
    const counter = await this.usageCounterRepository.findOne({ where: { tenantId, variableName } });
    if (counter) {
      counter.currentCount = Math.max(0, count);
      await this.usageCounterRepository.save(counter);
    } else {
      await this.usageCounterRepository.save(this.usageCounterRepository.create({ tenantId, variableName, currentCount: Math.max(0, count) }));
    }
  }

  /**
   * Consume una unidad para envíos automáticos (correos): true si se puede
   * enviar. Con el límite alcanzado, false; si Authoriza no responde, no
   * bloquea el envío.
   */
  async tryConsume(tenantId: string, variableName: string): Promise<boolean> {
    try {
      await this.validateAndIncrement(tenantId, variableName);
      return true;
    } catch (err: any) {
      return err?.response?.error !== 'LIMIT_REACHED';
    }
  }

  /** ¿El plan incluye la función? Si el paquete no la define o no se sabe, sí. */
  async isFeatureEnabled(tenantId: string, variableName: string): Promise<boolean> {
    try {
      const def = (await this.fetchLimits(tenantId)).limits.find((l) => l.variableName === variableName);
      return !def || Number(def.maxValue) >= 1;
    } catch {
      return true;
    }
  }

  async assertFeature(tenantId: string, variableName: string): Promise<void> {
    if (await this.isFeatureEnabled(tenantId, variableName)) return;
    const label = FEATURE_LABELS[variableName] || variableName;
    throw new ForbiddenException({
      error: 'FEATURE_DISABLED',
      feature: variableName,
      message: `Tu plan no incluye ${label}. Para usarla, cambia de plan en Mi plan.`,
    });
  }

  async decrement(tenantId: string, variableName: string): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const result = await queryRunner.query(
        `SELECT "currentCount" FROM manufacturing.usage_counters
         WHERE "tenantId" = $1 AND "variableName" = $2
         FOR UPDATE`,
        [tenantId, variableName],
      );

      if (!result || result.length === 0) {
        // No counter exists, nothing to decrement
        await queryRunner.commitTransaction();
        return;
      }

      const currentCount = result[0].currentCount;
      const newCount = Math.max(0, currentCount - 1);

      await queryRunner.query(
        `UPDATE manufacturing.usage_counters
         SET "currentCount" = $1, "updatedAt" = NOW()
         WHERE "tenantId" = $2 AND "variableName" = $3`,
        [newCount, tenantId, variableName],
      );

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        `Error decrementing counter for tenant ${tenantId}, variable ${variableName}: ${error.message}`,
      );
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Get all counters for a tenant.
   */
  async getCounters(tenantId: string): Promise<UsageCounter[]> {
    return this.usageCounterRepository.find({ where: { tenantId } });
  }

  /**
   * Invalidate the cache for a specific tenant.
   */
  invalidateCache(tenantId: string): void {
    this.limitsCache.delete(tenantId);
  }

  /** ¿Prueba vencida sin cambio de plan pedido? Si no se puede saber, no bloquea. */
  async isTrialLocked(tenantId: string): Promise<boolean> {
    try {
      return isTrialLocked(await this.fetchLimits(tenantId));
    } catch {
      return false;
    }
  }

  async assertNotTrialLocked(tenantId: string, message = TRIAL_EXPIRED_MESSAGE): Promise<void> {
    if (await this.isTrialLocked(tenantId)) {
      throw new ForbiddenException({ error: TRIAL_EXPIRED, message });
    }
  }

  /**
   * Invalidate the cache for all tenants.
   */
  invalidateAllCache(): void {
    this.limitsCache.clear();
  }

  /**
   * Los clientes de InOut ya no viven en la tabla local `customers`: son
   * usuarios de Authoriza con rol `clienteInout` en el contrato de InOut, y se
   * asignan directamente en Authoriza (que además hace cumplir el tope
   * nClientes). Por eso el contador local nunca subía. Devuelve cuántos hay
   * asignados, o null si Authoriza no respondió (se conserva el contador).
   */
  async countClientsFromAuthoriza(tenantId: string, authorization?: string): Promise<number | null> {
    if (!authorization) return null;
    try {
      const { contractId } = await this.fetchLimits(tenantId);
      if (!contractId) return null;
      const response = await firstValueFrom(
        this.httpService.get<any[]>(`${this.authorizaApiUrl}/api/user-roles/availability/${contractId}`, {
          headers: { Authorization: authorization },
        }),
      );
      const clientRole = (response.data || []).find((a: any) => a.role?.strName === 'clienteInout');
      return clientRole ? Number(clientRole.assigned) || 0 : 0;
    } catch (error) {
      this.logger.warn(`No se pudo contar clientes en Authoriza para ${tenantId}: ${error?.response?.status ?? ''} ${error.message}`);
      return null;
    }
  }

  /** Sincroniza el contador nClientes con el conteo real de Authoriza. */
  async syncClientsCounter(tenantId: string, authorization?: string): Promise<{ previousCount: number; actualCount: number } | null> {
    const actualCount = await this.countClientsFromAuthoriza(tenantId, authorization);
    if (actualCount === null) return null;
    let counter = await this.usageCounterRepository.findOne({ where: { tenantId, variableName: 'nClientes' } });
    const previousCount = counter?.currentCount ?? 0;
    if (!counter) {
      counter = this.usageCounterRepository.create({ tenantId, variableName: 'nClientes', currentCount: actualCount });
      await this.usageCounterRepository.save(counter);
    } else if (previousCount !== actualCount) {
      counter.currentCount = actualCount;
      await this.usageCounterRepository.save(counter);
    }
    return { previousCount, actualCount };
  }

  /**
   * Recalibrate counters for a tenant by counting actual records in the database.
   * This fixes any drift between the counter and the real number of records.
   */
  async recalibrateCounters(tenantId: string, authorization?: string): Promise<{
    tenantId: string;
    recalibrated: { variableName: string; previousCount: number; actualCount: number }[];
  }> {
    const recalibrated: { variableName: string; previousCount: number; actualCount: number }[] = [];

    // Count actual records for each variable
    const countQueries: Record<string, string> = {
      nMateriales: `SELECT COUNT(*) as count FROM manufacturing.materials WHERE "strTenantId" = $1 AND "dtmDeletedAt" IS NULL`,
      nMaterialesT: `SELECT COUNT(*) as count FROM manufacturing."materials-t" WHERE "strTenantId" = $1`,
      nProductos: `SELECT COUNT(*) as count FROM manufacturing.products WHERE "strTenantId" = $1`,
      nLotes: `SELECT COUNT(*) as count FROM manufacturing.product_productions WHERE "strTenantId" = $1`,
      nVentas: `SELECT COUNT(*) as count FROM manufacturing.sales WHERE "strTenantId" = $1`,
      nSesionesCap: `SELECT COUNT(*) as count FROM manufacturing.training_sessions WHERE "strTenantId" = $1`,
      nProveedores: `SELECT COUNT(*) as count FROM manufacturing.suppliers WHERE "strTenantId" = $1 AND "strStatus" = 'active'`,
      nBodegas: `SELECT COUNT(*) as count FROM manufacturing.warehouses WHERE "tenantId" = $1 AND status = 'active'`,
    };

    for (const [variableName, query] of Object.entries(countQueries)) {
      try {
        const result = await this.dataSource.query(query, [tenantId]);
        const actualCount = parseInt(result[0]?.count ?? '0', 10);

        // Get current counter value
        const counter = await this.usageCounterRepository.findOne({
          where: { tenantId, variableName },
        });
        const previousCount = counter?.currentCount ?? 0;

        // Update if different
        if (previousCount !== actualCount) {
          if (counter) {
            counter.currentCount = actualCount;
            await this.usageCounterRepository.save(counter);
          } else {
            const newCounter = this.usageCounterRepository.create({
              tenantId,
              variableName,
              currentCount: actualCount,
            });
            await this.usageCounterRepository.save(newCounter);
          }

          recalibrated.push({ variableName, previousCount, actualCount });
        }
      } catch (error) {
        this.logger.warn(
          `Could not recalibrate ${variableName} for tenant ${tenantId}: ${error.message}`,
        );
      }
    }

    // nClientes se cuenta en Authoriza (ver countClientsFromAuthoriza)
    const clients = await this.syncClientsCounter(tenantId, authorization);
    if (clients && clients.previousCount !== clients.actualCount) {
      recalibrated.push({ variableName: 'nClientes', ...clients });
    }

    return { tenantId, recalibrated };
  }

  /**
   * Check if a tenant is approaching any limit (>= 80%) and return warnings.
   */
  async getUsageWarnings(tenantId: string): Promise<{
    warnings: { variableName: string; displayName: string; currentCount: number; maxValue: number; percentage: number }[];
  }> {
    const limitsResponse = await this.fetchLimits(tenantId);
    const counters = await this.getCounters(tenantId);
    const warnings: { variableName: string; displayName: string; currentCount: number; maxValue: number; percentage: number }[] = [];

    for (const limit of limitsResponse.limits) {
      if (limit.targetApplication !== 'Inout') continue;

      const counter = counters.find(c => c.variableName === limit.variableName);
      const currentCount = counter?.currentCount ?? 0;
      const percentage = limit.maxValue > 0
        ? Math.round((currentCount / limit.maxValue) * 100)
        : 0;

      if (percentage >= 80) {
        warnings.push({
          variableName: limit.variableName,
          displayName: limit.displayName || VARIABLE_DISPLAY_NAMES[limit.variableName] || limit.variableName,
          currentCount,
          maxValue: limit.maxValue,
          percentage,
        });
      }
    }

    return { warnings };
  }

  /**
   * Reset a specific counter to 0 for monthly billing resets.
   * Only allowed for production_batches and sales.
   */
  async resetCounter(tenantId: string, variableName: string): Promise<void> {
    const counter = await this.usageCounterRepository.findOne({
      where: { tenantId, variableName },
    });

    if (counter) {
      counter.currentCount = 0;
      await this.usageCounterRepository.save(counter);
      this.logger.log(`Counter ${variableName} reset to 0 for tenant ${tenantId}`);
    }
  }
}
