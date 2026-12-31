import { Controller, Get, Injectable, Module, UseGuards } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { InternalKeyGuard } from '../common/internal-key.guard';
import { DAY_MS, bogotaMonthStart, dayKey, num } from '../dashboard/panel-utils';

interface ActivityRow { userId: string; lastAt: Date | string; events7: number; events30: number }

/**
 * Uso de InOut para el inicio de Authoriza: por negocio, la última vez que
 * trabajó y cuántos movimientos hizo, más lo vendido entre todos.
 * Los pedidos que hacen los clientes en la tienda no cuentan como uso del
 * negocio (sí cuando los factura o mueve inventario).
 */
@Injectable()
export class EcosystemMetricsService {
  constructor(private readonly db: DataSource) {}

  async metrics(now = new Date()) {
    const since7 = new Date(now.getTime() - 7 * DAY_MS);
    const since30 = new Date(now.getTime() - 30 * DAY_MS);
    const month = bogotaMonthStart(now);
    const prevMonth = bogotaMonthStart(now, -1);

    const [activity, sales, sold, online] = await Promise.all([
      this.db.query(
        `SELECT e.tid AS "userId", MAX(e.at) AS "lastAt",
                (COUNT(*) FILTER (WHERE e.at >= $1))::int AS "events7",
                (COUNT(*) FILTER (WHERE e.at >= $2))::int AS "events30"
           FROM (
             SELECT "strTenantId" AS tid, "dtmCreationDate"::timestamptz AS at FROM manufacturing.sales
             UNION ALL SELECT "strTenantId", "dtmCreationDate"::timestamptz FROM manufacturing.inventory_movements
             UNION ALL SELECT "tenantId", "openedAt" FROM manufacturing.cash_sessions
             UNION ALL SELECT "tenantId", "createdAt"::timestamptz FROM manufacturing.orders
                        WHERE source IS NULL OR source NOT IN ('MARKET', 'STORE')
           ) e
          WHERE e.tid IS NOT NULL
          GROUP BY e.tid`,
        [since7, since30],
      ) as Promise<ActivityRow[]>,
      // Ventas directas vigentes, por su fecha de venta (día de Colombia)
      this.db.query(
        `SELECT COALESCE(SUM(v) FILTER (WHERE d >= $1::date), 0) AS month,
                COALESCE(SUM(v) FILTER (WHERE d < $1::date), 0) AS prev,
                COUNT(DISTINCT tid) FILTER (WHERE d >= $1::date) AS businesses
           FROM (SELECT "strTenantId" AS tid, "dtmDate" AS d, COALESCE(total, "fltQuantity" * "fltUnitPrice") AS v
                   FROM manufacturing.sales WHERE "dtmVoidedAt" IS NULL AND "dtmDate" >= $2::date) s`,
        [dayKey(month), dayKey(prevMonth)],
      ),
      // Pedidos que ya son venta: entregados o facturados (mismo criterio del panel de InOut)
      this.db.query(
        `SELECT COALESCE(SUM(total) FILTER (WHERE at >= $1), 0) AS month,
                COALESCE(SUM(total) FILTER (WHERE at < $1), 0) AS prev
           FROM (SELECT total, COALESCE("invoicedAt"::timestamptz, "updatedAt"::timestamptz) AS at
                   FROM manufacturing.orders WHERE status::text IN ('DELIVERED', 'INVOICED')) o
          WHERE at >= $2`,
        [month, prevMonth],
      ),
      // Pedidos de las tiendas online y del MarketPlace, sin los cancelados
      this.db.query(
        `SELECT COUNT(*) FILTER (WHERE at >= $1) AS month,
                COALESCE(SUM(total) FILTER (WHERE at >= $1), 0) AS "monthValue",
                COUNT(*) FILTER (WHERE at < $1) AS prev,
                COUNT(DISTINCT tid) FILTER (WHERE at >= $1) AS stores
           FROM (SELECT "tenantId" AS tid, total, "createdAt"::timestamptz AS at
                   FROM manufacturing.orders WHERE source IN ('MARKET', 'STORE') AND status::text <> 'CANCELLED') o
          WHERE at >= $2`,
        [month, prevMonth],
      ),
    ]);

    return {
      application: 'Inout',
      startedAt: new Date(now.getTime() - process.uptime() * 1000).toISOString(),
      activity,
      metrics: {
        soldMonth: Math.round(num(sales[0]?.month) + num(sold[0]?.month)),
        soldPrevMonth: Math.round(num(sales[0]?.prev) + num(sold[0]?.prev)),
        sellingBusinesses: num(sales[0]?.businesses),
        onlineOrdersMonth: num(online[0]?.month),
        onlineOrdersValue: Math.round(num(online[0]?.monthValue)),
        onlineOrdersPrevMonth: num(online[0]?.prev),
        onlineStores: num(online[0]?.stores),
      },
    };
  }
}

/** Entre backends: lo consulta Authoriza con la clave interna. */
@Controller('internal/metrics')
@UseGuards(InternalKeyGuard)
export class EcosystemMetricsController {
  constructor(private readonly service: EcosystemMetricsService) {}

  @Get()
  metrics() {
    return this.service.metrics();
  }
}

@Module({ controllers: [EcosystemMetricsController], providers: [EcosystemMetricsService] })
export class EcosystemMetricsModule {}
