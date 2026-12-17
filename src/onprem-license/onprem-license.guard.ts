import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { onpremLicense } from './onprem-license';

export const SKIP_ONPREM_LICENSE = 'skipOnpremLicense';
/** Rutas que siguen disponibles sin licencia (estado e instalación de la licencia). */
export const SkipOnpremLicense = () => SetMetadata(SKIP_ONPREM_LICENSE, true);

/**
 * InOut en sitio: sin licencia válida no responde ninguna ruta (bloqueo total),
 * salvo las marcadas con @SkipOnpremLicense. En la nube no hace nada.
 */
@Injectable()
export class OnpremLicenseGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http' || !onpremLicense.isOnprem()) return true;
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_ONPREM_LICENSE, [context.getHandler(), context.getClass()]);
    if (skip) return true;
    const state = onpremLicense.state();
    if (state.valid) return true;
    throw new ForbiddenException({ error: state.code, message: state.message });
  }
}
