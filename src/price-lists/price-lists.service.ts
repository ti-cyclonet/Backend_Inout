import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { Product } from '../products/entities/product.entity';
import { Material } from '../materials/entities/material.entity';
import { MaterialT } from '../materials-t/entities/material-t.entity';
import { Combo } from '../combos/entities/combo.entity';
import { PriceList } from './entities/price-list.entity';
import { PriceListItem } from './entities/price-list-item.entity';
import { CustomerPricing as CustomerPricingRow } from './entities/customer-pricing.entity';
import { CreatePriceListDto, SetCustomerPricingDto, SetPriceListItemsDto, UpdatePriceListDto } from './dto/price-lists.dto';
import { CustomerPricing, itemKey, itemsError, nameError, percentError, PriceItemType, PriceTier } from './price-lists.rules';

const num = (v: unknown) => Number(v) || 0;

export interface PriceListView {
  id: string;
  name: string;
  discountPercent: number;
  active: boolean;
  items: number;
  customers: number;
}

export interface PriceListItemView {
  itemType: PriceItemType;
  itemId: string;
  code: string;
  name: string;
  basePrice: number;
  minQuantity: number;
  price: number;
  /** El ítem ya no existe o se inactivó. */
  missing: boolean;
}

@Injectable()
export class PriceListsService {
  constructor(private readonly dataSource: DataSource) {}

  // ── Listas ──

  async list(tenantId: string): Promise<PriceListView[]> {
    const m = this.dataSource.manager;
    const lists = await m.find(PriceList, { where: { tenantId }, order: { active: 'DESC', name: 'ASC' } });
    if (!lists.length) return [];
    const items: { listId: string; n: string }[] = await m.createQueryBuilder(PriceListItem, 'i')
      .select('i.listId', 'listId').addSelect('COUNT(DISTINCT i.itemType || i.itemId)', 'n')
      .where('i.tenantId = :tenantId', { tenantId }).groupBy('i.listId').getRawMany();
    const customers: { listId: string; n: string }[] = await m.createQueryBuilder(CustomerPricingRow, 'c')
      .select('c.priceListId', 'listId').addSelect('COUNT(*)', 'n')
      .where('c.tenantId = :tenantId AND c.priceListId IS NOT NULL', { tenantId }).groupBy('c.priceListId').getRawMany();
    const count = (rows: { listId: string; n: string }[], id: string) => num(rows.find((r) => r.listId === id)?.n);
    return lists.map((l) => ({
      id: l.id, name: l.name, discountPercent: num(l.discountPercent), active: l.active,
      items: count(items, l.id), customers: count(customers, l.id),
    }));
  }

  async create(tenantId: string, dto: CreatePriceListDto): Promise<PriceListView> {
    const name = dto.name.trim();
    this.check(nameError(name), percentError(dto.discountPercent ?? 0, 'El descuento general'));
    await this.assertNameFree(tenantId, name);
    const saved = await this.dataSource.manager.save(PriceList, {
      tenantId, name, discountPercent: String(dto.discountPercent ?? 0), active: true,
    });
    return { id: saved.id, name: saved.name, discountPercent: num(saved.discountPercent), active: true, items: 0, customers: 0 };
  }

  async update(tenantId: string, id: string, dto: UpdatePriceListDto): Promise<PriceListView> {
    const list = await this.find(tenantId, id);
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      this.check(nameError(name));
      if (name.toLowerCase() !== list.name.toLowerCase()) await this.assertNameFree(tenantId, name);
      list.name = name;
    }
    if (dto.discountPercent !== undefined) {
      this.check(percentError(dto.discountPercent, 'El descuento general'));
      list.discountPercent = String(dto.discountPercent);
    }
    if (dto.active !== undefined) list.active = dto.active;
    await this.dataSource.manager.save(PriceList, list);
    return (await this.list(tenantId)).find((l) => l.id === id)!;
  }

  async detail(tenantId: string, id: string): Promise<PriceListView & { lines: PriceListItemView[] }> {
    const view = (await this.list(tenantId)).find((l) => l.id === id);
    if (!view) throw new NotFoundException('Lista de precios no encontrada');
    const rows = await this.dataSource.manager.find(PriceListItem, { where: { tenantId, listId: id } });
    const info = await this.itemsInfo(this.dataSource.manager, tenantId, rows.map((r) => ({ itemType: r.itemType as PriceItemType, itemId: r.itemId })));
    const lines = rows.map((r) => {
      const it = info.get(itemKey(r.itemType, r.itemId));
      return {
        itemType: r.itemType as PriceItemType, itemId: r.itemId,
        code: it?.code || '', name: it?.name || 'Ítem eliminado', basePrice: it?.basePrice ?? 0,
        minQuantity: num(r.minQuantity), price: num(r.price), missing: !it,
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'es') || a.itemId.localeCompare(b.itemId) || a.minQuantity - b.minQuantity);
    return { ...view, lines };
  }

  /** Reemplaza todos los precios propios de la lista. */
  async setItems(tenantId: string, id: string, dto: SetPriceListItemsDto): Promise<PriceListView & { lines: PriceListItemView[] }> {
    await this.find(tenantId, id);
    const items = dto.items.map((i) => ({ ...i, minQuantity: i.minQuantity ?? 1 }));
    this.check(itemsError(items));
    await this.dataSource.transaction(async (m) => {
      const info = await this.itemsInfo(m, tenantId, items.map((i) => ({ itemType: i.itemType as PriceItemType, itemId: i.itemId })));
      const unknown = items.find((i) => !info.has(itemKey(i.itemType, i.itemId)));
      if (unknown) throw new BadRequestException('Uno de los ítems no existe en tu inventario.');
      await m.delete(PriceListItem, { tenantId, listId: id });
      if (items.length) {
        await m.insert(PriceListItem, items.map((i) => ({
          tenantId, listId: id, itemType: i.itemType, itemId: i.itemId,
          minQuantity: String(i.minQuantity), price: String(i.price),
        })));
      }
    });
    return this.detail(tenantId, id);
  }

  // ── Clientes ──

  async customers(tenantId: string): Promise<{ customerId: string; customerName: string | null; priceListId: string | null; discountPercent: number }[]> {
    const rows = await this.dataSource.manager.find(CustomerPricingRow, { where: { tenantId }, order: { customerName: 'ASC' } });
    return rows.map((r) => ({ customerId: r.customerId, customerName: r.customerName, priceListId: r.priceListId, discountPercent: num(r.discountPercent) }));
  }

  async setCustomer(tenantId: string, customerId: string, dto: SetCustomerPricingDto, actor: string | null) {
    const m = this.dataSource.manager;
    const current = await m.findOne(CustomerPricingRow, { where: { tenantId, customerId } });
    const priceListId = dto.priceListId === undefined ? current?.priceListId ?? null : dto.priceListId;
    const discountPercent = dto.discountPercent === undefined ? num(current?.discountPercent) : dto.discountPercent;
    this.check(percentError(discountPercent, 'El descuento del cliente'));
    if (priceListId) {
      const list = await this.find(tenantId, priceListId);
      if (!list.active) throw new BadRequestException(`La lista «${list.name}» está inactiva.`);
    }
    if (!priceListId && !discountPercent) {
      if (current) await m.delete(CustomerPricingRow, { id: current.id });
      return { customerId, priceListId: null, discountPercent: 0 };
    }
    await m.upsert(CustomerPricingRow, {
      tenantId, customerId, customerName: dto.customerName?.trim().slice(0, 200) || current?.customerName || null,
      priceListId, discountPercent: String(discountPercent), updatedBy: actor,
    }, ['tenantId', 'customerId']);
    return { customerId, priceListId, discountPercent };
  }

  /**
   * Lo que define los precios de un cliente en la venta. null si no tiene
   * lista activa ni descuento (paga el precio normal).
   */
  async pricingFor(tenantId: string, customerId: string | null | undefined, manager: EntityManager = this.dataSource.manager): Promise<CustomerPricing | null> {
    if (!customerId || !/^[0-9a-f-]{36}$/i.test(customerId)) return null;
    const row = await manager.findOne(CustomerPricingRow, { where: { tenantId, customerId } });
    if (!row) return null;
    const list = row.priceListId ? await manager.findOne(PriceList, { where: { tenantId, id: row.priceListId } }) : null;
    const activeList = list?.active ? list : null;
    const customerDiscount = num(row.discountPercent);
    if (!activeList && !customerDiscount) return null;
    const tiers = new Map<string, PriceTier[]>();
    if (activeList) {
      const items = await manager.find(PriceListItem, { where: { tenantId, listId: activeList.id } });
      for (const i of items) {
        const k = itemKey(i.itemType, i.itemId);
        const arr = tiers.get(k) || [];
        arr.push({ minQuantity: num(i.minQuantity), price: num(i.price) });
        tiers.set(k, arr);
      }
      for (const arr of tiers.values()) arr.sort((a, b) => a.minQuantity - b.minQuantity);
    }
    return {
      listId: activeList?.id ?? null, listName: activeList?.name ?? null,
      listDiscount: num(activeList?.discountPercent), customerDiscount, tiers,
    };
  }

  // ── Apoyo ──

  private check(...errors: (string | null)[]): void {
    const e = errors.find(Boolean);
    if (e) throw new BadRequestException(e);
  }

  private async find(tenantId: string, id: string): Promise<PriceList> {
    const list = await this.dataSource.manager.findOne(PriceList, { where: { tenantId, id } });
    if (!list) throw new NotFoundException('Lista de precios no encontrada');
    return list;
  }

  private async assertNameFree(tenantId: string, name: string): Promise<void> {
    const dup = await this.dataSource.manager.createQueryBuilder(PriceList, 'l')
      .where('l.tenantId = :tenantId AND LOWER(l.name) = LOWER(:name)', { tenantId, name }).getOne();
    if (dup) throw new ConflictException(`Ya existe la lista «${dup.name}».`);
  }

  /** Código, nombre y precio normal de los ítems (solo los que existen en el negocio). */
  private async itemsInfo(m: EntityManager, tenantId: string, refs: { itemType: PriceItemType; itemId: string }[]) {
    const out = new Map<string, { code: string; name: string; basePrice: number }>();
    const ids = (t: PriceItemType) => [...new Set(refs.filter((r) => r.itemType === t).map((r) => r.itemId))];
    const p = ids('product');
    if (p.length) for (const e of await m.find(Product, { where: { strId: In(p), strTenantId: tenantId } as any })) {
      out.set(itemKey('product', e.strId), { code: e.strCode, name: e.strName, basePrice: num(e.fltPrice) });
    }
    const mt = ids('material');
    if (mt.length) for (const e of await m.find(Material, { where: { strId: In(mt), strTenantId: tenantId } as any })) {
      out.set(itemKey('material', e.strId), { code: e.strCode, name: `${e.strName}${e.strSalePresentation ? ' - ' + e.strSalePresentation : ''}`, basePrice: num(e.fltSalePrice) });
    }
    const tt = ids('material_t');
    if (tt.length) for (const e of await m.find(MaterialT, { where: { strId: In(tt), strTenantId: tenantId } as any })) {
      out.set(itemKey('material_t', e.strId), { code: e.strCode, name: `${e.strName}${e.strSalePresentation ? ' - ' + e.strSalePresentation : ''}`, basePrice: num(e.fltSalePrice) });
    }
    const k = ids('kit');
    if (k.length) for (const e of await m.find(Combo, { where: { strId: In(k), strTenantId: tenantId, strType: 'KIT' } as any })) {
      out.set(itemKey('kit', e.strId), { code: e.strCode || '', name: e.strName, basePrice: num(e.fltPrice) });
    }
    return out;
  }
}
