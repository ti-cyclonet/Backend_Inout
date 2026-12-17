import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TenantModules } from './entities/tenant-modules.entity';
import { LimitEnforcementService } from '../usage-counters/limit-enforcement.service';
import { BusinessContext, MODULES, ModuleKey, resolveModules, validateModuleChange } from './business-modules.catalog';
import { MarketplaceConfig } from '../marketplace-config/entities/marketplace-config.entity';
import { resolveMenuExtras } from '../marketplace-config/menu-extras';

@Injectable()
export class BusinessModulesService {
  private readonly logger = new Logger(BusinessModulesService.name);

  constructor(
    @InjectRepository(TenantModules)
    private readonly repo: Repository<TenantModules>,
    @InjectRepository(MarketplaceConfig)
    private readonly marketplaceRepo: Repository<MarketplaceConfig>,
    private readonly limits: LimitEnforcementService,
  ) {}

  /** Sector del contrato y funciones del plan (Authoriza). Si no se puede consultar: 'general', todo incluido. */
  private async contract(tenantId: string): Promise<{ sector: string; plan: Record<string, number> }> {
    try {
      const res = await this.limits.fetchLimits(tenantId);
      const plan: Record<string, number> = {};
      for (const l of res.limits || []) {
        if (l.limitType === 'feature' || /^f[A-Z]/.test(l.variableName)) plan[l.variableName] = Number(l.maxValue);
      }
      return { sector: res.businessSector || 'general', plan };
    } catch (err) {
      this.logger.warn(`Sin contrato para ${tenantId}: ${(err as Error).message}`);
      return { sector: 'general', plan: {} };
    }
  }

  /** Cocina oculta (solo domicilios) según la carta de la tienda. */
  private async venue(tenantId: string): Promise<boolean> {
    const cfg = await this.marketplaceRepo.findOne({ where: { tenantId }, select: ['id', 'menuExtras'] });
    return !!resolveMenuExtras(cfg?.menuExtras).deliveryOnly;
  }

  private async load(tenantId: string) {
    const [contract, row, deliveryOnly] = await Promise.all([
      this.contract(tenantId), this.repo.findOne({ where: { tenantId } }), this.venue(tenantId),
    ]);
    const ctx: BusinessContext = { deliveryOnly, plan: contract.plan };
    return { sector: contract.sector, row, ctx };
  }

  async get(tenantId: string) {
    const { sector, row, ctx } = await this.load(tenantId);
    return resolveModules(sector, row?.modules, ctx);
  }

  async isEnabled(tenantId: string, key: ModuleKey): Promise<boolean> {
    return !!(await this.get(tenantId)).modules.find((m) => m.key === key)?.enabled;
  }

  /** ¿Activa? Si no se puede consultar, lo que ya existía sí; mesas y cocina no. */
  async isEnabledSafe(tenantId: string, key: ModuleKey): Promise<boolean> {
    try {
      return await this.isEnabled(tenantId, key);
    } catch (err) {
      this.logger.warn(`No se pudo leer ${key} de ${tenantId}: ${(err as Error).message}`);
      return key !== 'kitchen' && key !== 'tables';
    }
  }

  /** 403 MODULE_DISABLED si el negocio apagó la función o su plan no la trae. */
  async assertEnabled(tenantId: string, key: ModuleKey): Promise<void> {
    const res = await this.get(tenantId);
    const m = res.modules.find((x) => x.key === key);
    if (m?.enabled) return;
    const def = MODULES.find((x) => x.key === key)!;
    throw new ForbiddenException({
      error: 'MODULE_DISABLED',
      module: key,
      message: m?.blockedReason || `${def.name} está desactivada en tu negocio. Actívala en Configuración › Funciones de mi negocio.`,
    });
  }

  async set(tenantId: string, key: unknown, enabled: unknown) {
    const { sector, row: saved, ctx } = await this.load(tenantId);
    const change = validateModuleChange(key, enabled, ctx, sector);
    if (typeof change === 'string') throw new BadRequestException(change);
    const def = MODULES.find((m) => m.key === change.key)!;
    if (change.enabled && def.requires) {
      const current = resolveModules(sector, saved?.modules, ctx);
      if (!current.modules.find((m) => m.key === def.requires)?.enabled) {
        const req = MODULES.find((m) => m.key === def.requires)!;
        throw new BadRequestException(`Primero activa ${req.name.toLowerCase()}.`);
      }
    }
    const row = saved || this.repo.create({ tenantId, modules: {} });
    row.modules = { ...(row.modules || {}), [change.key]: change.enabled };
    await this.repo.save(row);
    return resolveModules(sector, row.modules, ctx);
  }
}
