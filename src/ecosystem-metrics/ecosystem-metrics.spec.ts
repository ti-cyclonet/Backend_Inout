import { GUARDS_METADATA } from '@nestjs/common/constants';
import { InternalKeyGuard } from '../common/internal-key.guard';
import { EcosystemMetricsController, EcosystemMetricsService } from './ecosystem-metrics.module';

describe('Uso de InOut para Authoriza', () => {
  it('exige la clave interna', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, EcosystemMetricsController)).toContain(InternalKeyGuard);
  });

  it('suma ventas directas y pedidos vendidos, con el mes de Colombia', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ userId: 't1', lastAt: '2026-12-31T01:00:00Z', events7: 3, events30: 9 }])
      .mockResolvedValueOnce([{ month: '100000.40', prev: '50000', businesses: '2' }])
      .mockResolvedValueOnce([{ month: '20000', prev: '0' }])
      .mockResolvedValueOnce([{ month: '4', monthValue: '80000', prev: '1', stores: '2' }]);
    // 1 de enero en UTC, todavía 31 de diciembre en Colombia
    const r = await new EcosystemMetricsService({ query } as any).metrics(new Date('2027-01-01T02:00:00Z'));
    expect(query.mock.calls[1][1]).toEqual(['2026-12-01', '2026-11-01']);
    expect(r.activity).toHaveLength(1);
    expect(r.metrics).toEqual({
      soldMonth: 120000, soldPrevMonth: 50000, sellingBusinesses: 2,
      onlineOrdersMonth: 4, onlineOrdersValue: 80000, onlineOrdersPrevMonth: 1, onlineStores: 2,
    });
  });
});
