import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';

const digest = (v: string) => createHash('sha256').update(v).digest();

/** Rutas entre backends: exige INTERNAL_API_KEY en la cabecera x-internal-key. Sin clave configurada, no entra nadie. */
@Injectable()
export class InternalKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.INTERNAL_API_KEY || '';
    const raw = context.switchToHttp().getRequest().headers?.['x-internal-key'];
    const key = String((Array.isArray(raw) ? raw[0] : raw) || '');
    if (!expected || !key || !timingSafeEqual(digest(key), digest(expected))) throw new UnauthorizedException();
    return true;
  }
}
