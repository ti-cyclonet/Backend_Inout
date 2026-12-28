import { ForbiddenException } from '@nestjs/common';

/**
 * Rol de cliente (clienteInout): solo compra en la tienda del negocio. Se valida
 * con el token, igual que el de cocina, para que aplique a TODA ruta con sesión:
 * varias solo piden estar autenticado y no declaran @Roles.
 */
export const CUSTOMER_ROLE = 'clienteInout';

/** Rutas de la tienda para el cliente con sesión: su pedido, su crédito y sus bonos. */
const STORE_ROUTES = /^\/api\/(orders|credit|gift-cards)\/marketplace(\/|$)/;

export function customerMayAccess(url: string): boolean {
  return STORE_ROUTES.test(String(url || '').split('?')[0]);
}

export function assertCustomerScope(role: unknown, url: string): void {
  if (role === CUSTOMER_ROLE && !customerMayAccess(url)) {
    throw new ForbiddenException('Tu cuenta es de cliente: solo puedes usarla en la tienda del negocio.');
  }
}
