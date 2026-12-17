import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ModuleKey } from './business-modules.catalog';
import { BusinessModulesService } from './business-modules.service';

export const MODULE_KEY = 'requiredBusinessModule';

/**
 * La ruta necesita una función de mi negocio activa (ej. 'payables'). Va con
 * ModuleGuard, después del JwtAuthGuard. Si la función está apagada o el plan
 * no la trae: 403 MODULE_DISABLED.
 */
export const RequireModule = (key: ModuleKey) => SetMetadata(MODULE_KEY, key);

@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly modules: BusinessModulesService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const key = this.reflector.getAllAndOverride<ModuleKey>(MODULE_KEY, [context.getHandler(), context.getClass()]);
    if (!key) return true;
    const tenantId: string | undefined = context.switchToHttp().getRequest()?.user?.tenantId;
    if (!tenantId) return true;
    await this.modules.assertEnabled(tenantId, key);
    return true;
  }
}
