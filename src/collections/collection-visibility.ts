import { BadRequestException } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { Collection } from './collection.entity';
import { collectionStatus, notOrderableMessage } from './collection-rules';

interface WithCollection {
  strId: string;
  strName?: string;
  strCollectionId?: string | null;
}

/**
 * Tienda en línea: quita los productos cuya colección aún no empieza o ya
 * cerró, y a los que quedan les pone `collection` ({ id, name }) para que la
 * tienda los filtre. Los productos sin colección no cambian.
 */
export async function applyCollectionVisibility<T extends WithCollection>(
  dataSource: DataSource,
  products: T[],
  now: Date = new Date(),
): Promise<(T & { collection: { id: string; name: string } | null })[]> {
  const ids = [...new Set(products.map((p) => p.strCollectionId).filter(Boolean))] as string[];
  const collections = ids.length ? await dataSource.getRepository(Collection).find({ where: { id: In(ids) } }) : [];
  const byId = new Map(collections.map((c) => [c.id, c]));
  const out: (T & { collection: { id: string; name: string } | null })[] = [];
  for (const p of products) {
    const c = p.strCollectionId ? byId.get(p.strCollectionId) : undefined;
    if (!c) {
      out.push({ ...p, collection: null });
      continue;
    }
    if (collectionStatus(c, now) !== 'ACTIVE') continue;
    out.push({ ...p, collection: { id: c.id, name: c.name } });
  }
  return out;
}

/**
 * Pedido de la tienda en línea: no deja pedir productos de una colección que
 * no está vigente (alguien con el enlace viejo o el carrito guardado).
 */
export async function assertCollectionsOrderable(
  dataSource: DataSource,
  tenantId: string,
  items: { productId?: string; itemType?: string; productName?: string }[],
  now: Date = new Date(),
): Promise<void> {
  const productIds = [...new Set((items || []).filter((l) => (l?.itemType || 'product') === 'product' && l?.productId).map((l) => l.productId as string))];
  if (!productIds.length) return;
  const rows: { strId: string; strName: string; strCollectionId: string | null }[] = await dataSource.query(
    `SELECT "strId"::text AS "strId", "strName", "strCollectionId"
       FROM manufacturing.products
      WHERE "strTenantId" = $1 AND "strId"::text = ANY($2) AND "strCollectionId" IS NOT NULL`,
    [tenantId, productIds],
  );
  if (!rows.length) return;
  const collections = await dataSource.getRepository(Collection).find({
    where: { id: In([...new Set(rows.map((r) => r.strCollectionId as string))]), tenantId },
  });
  const byId = new Map(collections.map((c) => [c.id, c]));
  for (const r of rows) {
    const c = byId.get(r.strCollectionId as string);
    const msg = c ? notOrderableMessage(r.strName, c, now) : null;
    if (msg) throw new BadRequestException(msg);
  }
}
