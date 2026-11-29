import { HttpException, Injectable } from '@nestjs/common';

/**
 * Datos con los que CycloNet le factura al negocio (Configuración › Datos de
 * facturación). Authoriza es la dueña de esos datos (la identidad del
 * titular): aquí solo se le piden y se le envían con la clave interna, para
 * el tenant de la sesión. Si el tenant es un dependiente, Authoriza usa los
 * del usuario principal, igual que con las facturas.
 */
@Injectable()
export class BillingProfileService {
  private readonly base = `${(process.env.AUTHORIZA_API_URL || 'http://localhost:3000').replace(/\/+$/, '')}/api/billing-profile`;

  private async call<T = any>(tenantId: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/tenants/${encodeURIComponent(tenantId)}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', 'x-internal-key': process.env.INTERNAL_API_KEY || '', ...(init.headers || {}) },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HttpException({ error: 'AUTHORIZA_UNREACHABLE', message: 'No pudimos consultar tus datos de facturación. Intenta de nuevo en un momento.' }, 502);
    }
    const body: any = await res.json().catch(() => null);
    // 401 aquí es la clave interna (no la sesión del usuario): no cerrarle la sesión
    if (res.status === 401) throw new HttpException({ message: 'No pudimos consultar tus datos de facturación. Intenta de nuevo en un momento.' }, 502);
    if (!res.ok) throw new HttpException(body || { message: `HTTP ${res.status}` }, res.status);
    return body as T;
  }

  get(tenantId: string) {
    return this.call(tenantId);
  }

  save(tenantId: string, body: any) {
    return this.call(tenantId, { method: 'PUT', body: JSON.stringify(body || {}) });
  }
}
