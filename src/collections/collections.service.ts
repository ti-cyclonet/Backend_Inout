import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Collection } from './collection.entity';
import { Product } from '../products/entities/product.entity';
import {
  CollectionInput, CollectionStatus, cleanCollection, cleanProductIds, collectionStatus, isNewCollection,
} from './collection-rules';

const ID = /^[0-9a-fA-F-]{8,64}$/;

export interface CollectionView {
  id: string;
  name: string;
  description: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  showBanner: boolean;
  status: CollectionStatus;
  isNew: boolean;
  productCount: number;
  productIds: string[];
}

@Injectable()
export class CollectionsService {
  constructor(
    @InjectRepository(Collection) private readonly collections: Repository<Collection>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  private async view(cs: Collection[], tenantId: string): Promise<CollectionView[]> {
    const ids = cs.map((c) => c.id);
    const members = ids.length
      ? await this.products.find({ where: { strTenantId: tenantId, strCollectionId: In(ids) } as any, select: { strId: true, strCollectionId: true } as any })
      : [];
    const now = new Date();
    return cs.map((c) => {
      const productIds = members.filter((p: any) => p.strCollectionId === c.id).map((p) => p.strId);
      return {
        id: c.id, name: c.name, description: c.description, startsAt: c.startsAt, endsAt: c.endsAt, showBanner: c.showBanner,
        status: collectionStatus(c, now), isNew: isNewCollection(c, now), productCount: productIds.length, productIds,
      };
    });
  }

  private async own(id: string, tenantId: string): Promise<Collection> {
    const c = ID.test(id || '') ? await this.collections.findOne({ where: { id, tenantId } }) : null;
    if (!c) throw new NotFoundException('Colección no encontrada.');
    return c;
  }

  /** Panel: todas, las vigentes y próximas primero. */
  async list(tenantId: string): Promise<CollectionView[]> {
    const cs = await this.collections.find({ where: { tenantId }, order: { startsAt: 'DESC', createdAt: 'DESC' } });
    const order: Record<CollectionStatus, number> = { ACTIVE: 0, UPCOMING: 1, ENDED: 2 };
    return (await this.view(cs, tenantId)).sort((a, b) => order[a.status] - order[b.status]);
  }

  async create(tenantId: string, input: CollectionInput): Promise<CollectionView> {
    const saved = await this.collections.save(this.collections.create({ tenantId, ...cleanCollection(input) }));
    return (await this.view([saved], tenantId))[0];
  }

  async update(id: string, tenantId: string, input: CollectionInput): Promise<CollectionView> {
    const c = await this.own(id, tenantId);
    Object.assign(c, cleanCollection(input));
    const saved = await this.collections.save(c);
    return (await this.view([saved], tenantId))[0];
  }

  /** Borra la colección; sus productos quedan sin colección (no se borran). */
  async remove(id: string, tenantId: string): Promise<{ deleted: true }> {
    const c = await this.own(id, tenantId);
    await this.products.update({ strTenantId: tenantId, strCollectionId: c.id } as any, { strCollectionId: null } as any);
    await this.collections.delete({ id: c.id, tenantId });
    return { deleted: true };
  }

  /**
   * Fija los productos de la colección (reemplaza la lista). Las presentaciones
   * de una misma familia (tallas) van juntas: elegir una mete a todas.
   */
  async setProducts(id: string, tenantId: string, rawIds: unknown): Promise<CollectionView> {
    const c = await this.own(id, tenantId);
    const ids = cleanProductIds(rawIds);
    const picked = ids.length ? await this.products.find({ where: { strTenantId: tenantId, strId: In(ids) } }) : [];
    const groups = [...new Set(picked.map((p) => p.strVariantGroupId).filter(Boolean))] as string[];
    const family = groups.length
      ? await this.products.find({ where: { strTenantId: tenantId, strVariantGroupId: In(groups) } as any, select: { strId: true } as any })
      : [];
    const finalIds = [...new Set([...picked.map((p) => p.strId), ...family.map((p) => p.strId)])];

    await this.dataSource.transaction(async (m) => {
      await m.getRepository(Product).update({ strTenantId: tenantId, strCollectionId: c.id } as any, { strCollectionId: null } as any);
      if (finalIds.length) {
        await m.getRepository(Product).update({ strTenantId: tenantId, strId: In(finalIds) } as any, { strCollectionId: c.id } as any);
      }
    });
    return (await this.view([c], tenantId))[0];
  }

  /** Panel: productos de la tienda para elegir los de cada colección (liviano, sin imágenes). */
  async pickableProducts(tenantId: string) {
    const rows = await this.products.find({ where: { strTenantId: tenantId }, order: { strName: 'ASC' } });
    return rows.map((p: any) => ({
      id: p.strId,
      name: p.strName,
      variant: p.strVariantLabel || null,
      variantGroupId: p.strVariantGroupId || null,
      collectionId: p.strCollectionId || null,
      stock: Number(p.ingQuantity) || 0,
      visible: !!p.blnMarketplaceVisible,
    }));
  }

  /**
   * Tienda en línea: colecciones vigentes y próximas que se anuncian (para el
   * aviso "Nueva colección" / "Próximamente" y los filtros).
   */
  async storefront(tenantId: string) {
    if (!ID.test(tenantId || '')) return [];
    const now = new Date();
    const cs = await this.collections.find({ where: { tenantId }, order: { startsAt: 'ASC' } });
    return cs
      .map((c) => ({ c, status: collectionStatus(c, now) }))
      .filter(({ status }) => status !== 'ENDED')
      .map(({ c, status }) => ({
        id: c.id, name: c.name, description: c.description, startsAt: c.startsAt, endsAt: c.endsAt,
        status, isNew: isNewCollection(c, now), showBanner: c.showBanner,
      }));
  }

  /**
   * Reporte de la colección: por producto (y talla), stock actual, unidades
   * vendidas y lo vendido en pesos (ventas no anuladas, en caja o en línea).
   */
  async report(id: string, tenantId: string) {
    const c = await this.own(id, tenantId);
    const items = await this.products.find({ where: { strTenantId: tenantId, strCollectionId: c.id } as any, order: { strName: 'ASC' } });
    const ids = items.map((p) => p.strId);
    const sold: { id: string; units: string; revenue: string }[] = ids.length
      ? await this.dataSource.query(
          `SELECT id, SUM(cantidad) AS units, SUM(valor) AS revenue FROM (
             SELECT linea->>'productId' AS id,
                    COALESCE((linea->>'quantity')::numeric, 0) AS cantidad,
                    COALESCE((linea->>'subtotal')::numeric, COALESCE((linea->>'quantity')::numeric, 0) * COALESCE((linea->>'unitPrice')::numeric, 0)) AS valor
               FROM manufacturing.sales s
               CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.items) = 'array' THEN s.items ELSE '[]'::jsonb END) AS linea
              WHERE s."strTenantId" = $1 AND s."dtmVoidedAt" IS NULL
             UNION ALL
             SELECT s."strProductId"::text AS id, s."fltQuantity" AS cantidad, COALESCE(s.subtotal, 0) AS valor
               FROM manufacturing.sales s
              WHERE s."strTenantId" = $1 AND s."dtmVoidedAt" IS NULL
                AND (s.items IS NULL OR jsonb_typeof(s.items) <> 'array' OR jsonb_array_length(s.items) = 0)
           ) t
           WHERE id = ANY($2)
           GROUP BY id`,
          [tenantId, ids],
        )
      : [];
    const byId = new Map(sold.map((r) => [r.id, { units: Number(r.units) || 0, revenue: Number(r.revenue) || 0 }]));
    const rows = items.map((p) => {
      const s = byId.get(p.strId) || { units: 0, revenue: 0 };
      const stock = Number(p.ingQuantity) || 0;
      return {
        productId: p.strId,
        name: p.strName,
        variant: (p as any).strVariantLabel || null,
        price: Number(p.fltPrice) || 0,
        stock,
        unitsSold: Math.round(s.units),
        revenue: Math.round(s.revenue),
        // Lo bajo pedido no se agota: se fabrica cuando lo piden (su stock suele ser 0)
        madeToOrder: !!p.blnMadeToOrder,
        soldOut: !p.blnMadeToOrder && stock <= 0 && s.units > 0,
      };
    });
    return {
      collection: (await this.view([c], tenantId))[0],
      totals: {
        products: rows.length,
        unitsSold: rows.reduce((a, r) => a + r.unitsSold, 0),
        revenue: rows.reduce((a, r) => a + r.revenue, 0),
        stockLeft: rows.reduce((a, r) => a + (r.madeToOrder ? 0 : Math.max(0, r.stock)), 0),
        soldOut: rows.filter((r) => r.soldOut).length,
      },
      rows,
    };
  }
}
