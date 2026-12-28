import { ForbiddenException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

describe('Rol de cliente', () => {
  const strategy = new JwtStrategy({ get: () => 'secreto' } as any);
  const call = (rol: string, method: string, originalUrl: string) =>
    strategy.validate({ method, originalUrl }, { sub: 'u1', tenantId: 't1', rol });

  it('usa todo lo de la tienda', async () => {
    for (const [method, url] of [
      ['GET', '/api/orders/marketplace/me/last-contact'],
      ['GET', '/api/orders/marketplace/me/orders?page=1'],
      ['POST', '/api/orders/marketplace/authenticated'],
      ['GET', '/api/credit/marketplace/me'],
      ['GET', '/api/credit/marketplace/statement'],
      ['POST', '/api/credit/marketplace/request'],
      ['GET', '/api/gift-cards/marketplace/mine'],
      ['POST', '/api/gift-cards/marketplace/claim'],
    ]) {
      await expect(call('clienteInout', method, url)).resolves.toMatchObject({ tenantId: 't1', role: 'clienteInout' });
    }
  });

  it('no usa nada de la aplicación', async () => {
    for (const url of ['/api/sales', '/api/orders', '/api/customers', '/api/gift-cards', '/api/credit/accounts',
      '/api/dashboard', '/api/marketplace-config', '/api/orders/marketplaces', '/api/sales?x=/api/orders/marketplace/me']) {
      await expect(call('clienteInout', 'GET', url)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('el equipo del negocio no se ve afectado', async () => {
    await expect(call('operatorInout', 'GET', '/api/sales')).resolves.toMatchObject({ role: 'operatorInout' });
  });
});
