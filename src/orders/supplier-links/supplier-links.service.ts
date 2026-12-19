import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { SupplierLink } from './supplier-link.entity';
import { Product } from '../../products/entities/product.entity';
import { BusinessParamsService } from '../../config/business-params.service';
import { newInviteCode, normalizeInviteCode } from './supplier-links-rules';

const ID = /^[0-9a-fA-F-]{8,64}$/;

/** Cómo ve el enlace cada negocio. */
export interface LinkView {
  id: string;
  /** STORE: yo vendo y él fabrica · WORKSHOP: yo fabrico para esa tienda. */
  role: 'STORE' | 'WORKSHOP';
  status: string;
  inviteCode: string | null;
  partnerName: string | null;
  createdAt: Date;
  acceptedAt: Date | null;
}

/**
 * Enlaces tienda ↔ taller: invitación, aceptación, cancelación, catálogo del
 * taller y qué producto del taller fabrica cada producto de la tienda.
 * El pedido automático y la sincronización viven en OrdersService.
 */
@Injectable()
export class SupplierLinksService {
  constructor(
    @InjectRepository(SupplierLink) private readonly links: Repository<SupplierLink>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    private readonly params: BusinessParamsService,
  ) {}

  /** Nombre del negocio (parámetro NEGOCIO_NOMBRE del período activo). */
  async businessName(tenantId: string): Promise<string> {
    try {
      const p = await this.params.getParams(tenantId);
      const name = String(p?.['NEGOCIO_NOMBRE'] ?? '').trim();
      return name || 'Negocio';
    } catch {
      return 'Negocio';
    }
  }

  private view(l: SupplierLink, tenantId: string): LinkView {
    const role = l.storeTenantId === tenantId ? 'STORE' : 'WORKSHOP';
    return {
      id: l.id,
      role,
      status: l.status,
      // El código solo le sirve a la tienda (para compartirlo) mientras está pendiente
      inviteCode: role === 'STORE' && l.status === 'PENDING' ? l.inviteCode : null,
      partnerName: role === 'STORE' ? l.workshopName : l.storeName,
      createdAt: l.createdAt,
      acceptedAt: l.acceptedAt,
    };
  }

  /** Enlaces donde participa el negocio (como tienda o como taller), sin los cancelados. */
  async list(tenantId: string): Promise<LinkView[]> {
    const rows = await this.links.find({
      where: [
        { storeTenantId: tenantId, status: In(['PENDING', 'ACTIVE']) },
        { workshopTenantId: tenantId, status: 'ACTIVE' },
      ],
      order: { createdAt: 'DESC' },
    });
    return rows.map((l) => this.view(l, tenantId));
  }

  /** La tienda crea una invitación (o recupera la pendiente). */
  async invite(storeTenantId: string): Promise<LinkView> {
    const pending = await this.links.findOne({ where: { storeTenantId, status: 'PENDING' } });
    if (pending) return this.view(pending, storeTenantId);
    let code = newInviteCode();
    for (let i = 0; i < 5 && (await this.links.count({ where: { inviteCode: code } })); i++) code = newInviteCode();
    const saved = await this.links.save(this.links.create({
      storeTenantId,
      inviteCode: code,
      status: 'PENDING',
      storeName: await this.businessName(storeTenantId),
    }));
    return this.view(saved, storeTenantId);
  }

  /** El taller acepta con el código que le compartió la tienda. */
  async accept(workshopTenantId: string, rawCode: unknown): Promise<LinkView> {
    const code = normalizeInviteCode(rawCode);
    if (!code) throw new BadRequestException('El código no es válido. Tiene la forma TLR-XXXXXX.');
    const link = await this.links.findOne({ where: { inviteCode: code } });
    if (!link || link.status !== 'PENDING') throw new NotFoundException('No hay una invitación pendiente con ese código.');
    if (link.storeTenantId === workshopTenantId) throw new BadRequestException('No puedes enlazar tu negocio consigo mismo.');
    const dup = await this.links.findOne({ where: { storeTenantId: link.storeTenantId, workshopTenantId, status: 'ACTIVE' } });
    if (dup) throw new BadRequestException('Ya estás enlazado con ese negocio.');
    link.workshopTenantId = workshopTenantId;
    link.workshopName = await this.businessName(workshopTenantId);
    link.storeName = await this.businessName(link.storeTenantId);
    link.status = 'ACTIVE';
    link.acceptedAt = new Date();
    return this.view(await this.links.save(link), workshopTenantId);
  }

  /** Cualquiera de los dos cancela el enlace; la tienda deja de enviarle pedidos. */
  async revoke(id: string, tenantId: string): Promise<{ revoked: boolean }> {
    this.assertId(id);
    const link = await this.links.findOne({ where: { id } });
    if (!link || (link.storeTenantId !== tenantId && link.workshopTenantId !== tenantId)) throw new NotFoundException('Enlace no encontrado.');
    if (link.status === 'REVOKED') return { revoked: true };
    link.status = 'REVOKED';
    link.revokedAt = new Date();
    link.revokedBy = tenantId;
    await this.links.save(link);
    // Los productos de la tienda dejan de estar enlazados a ese taller
    await this.products.update({ strTenantId: link.storeTenantId, strSupplierLinkId: link.id } as any, { strSupplierLinkId: null, strSupplierProductId: null } as any);
    return { revoked: true };
  }

  /** Enlace activo donde el negocio es la tienda (para pedir o mapear productos). */
  async activeForStore(id: string, storeTenantId: string): Promise<SupplierLink> {
    this.assertId(id);
    const link = await this.links.findOne({ where: { id, storeTenantId, status: 'ACTIVE' } });
    if (!link?.workshopTenantId) throw new NotFoundException('El negocio enlazado no existe o el enlace ya no está activo.');
    return link;
  }

  /** Productos del taller que la tienda puede enlazar (los activos del taller). Solo nombre, precio y si es bajo pedido. */
  async workshopCatalog(id: string, storeTenantId: string) {
    const link = await this.activeForStore(id, storeTenantId);
    const rows = await this.products.find({
      where: { strTenantId: link.workshopTenantId! },
      select: ['strId', 'strName', 'fltPrice', 'strMeasurementUnit', 'blnMadeToOrder', 'intProductionLeadMinutes', 'strStatus'],
      order: { strName: 'ASC' },
    });
    return rows
      .filter((p) => String(p.strStatus || 'active').toLowerCase() !== 'inactive')
      .map((p) => ({
        id: p.strId,
        name: p.strName,
        price: Number(p.fltPrice) || 0,
        unit: p.strMeasurementUnit,
        madeToOrder: !!p.blnMadeToOrder,
        leadMinutes: p.intProductionLeadMinutes ?? null,
      }));
  }

  /** Productos de la tienda y a qué producto del taller están enlazados (de este enlace o de ninguno). */
  async mappings(id: string, storeTenantId: string) {
    await this.activeForStore(id, storeTenantId);
    const rows = await this.products.find({
      where: { strTenantId: storeTenantId },
      select: ['strId', 'strName', 'fltPrice', 'blnMadeToOrder', 'strSupplierLinkId', 'strSupplierProductId'],
      order: { strName: 'ASC' },
    });
    return rows
      .filter((p) => !p.strSupplierLinkId || p.strSupplierLinkId === id)
      .map((p) => ({
        productId: p.strId,
        name: p.strName,
        price: Number(p.fltPrice) || 0,
        madeToOrder: !!p.blnMadeToOrder,
        workshopProductId: p.strSupplierLinkId === id ? p.strSupplierProductId : null,
      }));
  }

  /** Enlaza (o desenlaza con null) un producto de la tienda al producto del taller que lo fabrica. */
  async setMapping(id: string, storeTenantId: string, storeProductId: string, workshopProductId: string | null) {
    const link = await this.activeForStore(id, storeTenantId);
    this.assertId(storeProductId);
    const product = await this.products.findOne({ where: { strId: storeProductId, strTenantId: storeTenantId } });
    if (!product) throw new NotFoundException('Producto no encontrado.');
    if (workshopProductId) {
      this.assertId(workshopProductId);
      const wp = await this.products.findOne({ where: { strId: workshopProductId, strTenantId: link.workshopTenantId! } });
      if (!wp) throw new BadRequestException('Ese producto no es del negocio enlazado.');
      // Lo fabrica el taller: se vende bajo pedido aunque no haya stock
      product.blnMadeToOrder = true;
    }
    product.strSupplierLinkId = workshopProductId ? link.id : null;
    product.strSupplierProductId = workshopProductId || null;
    await this.products.save(product);
    return { productId: product.strId, workshopProductId: product.strSupplierProductId, madeToOrder: product.blnMadeToOrder };
  }

  private assertId(v: string) {
    if (!ID.test(v || '')) throw new BadRequestException('Identificador inválido.');
  }

  /** Solo el dueño del enlace (como tienda) puede ver el pedido del otro lado. */
  assertParty(link: SupplierLink | null, tenantId: string) {
    if (!link || (link.storeTenantId !== tenantId && link.workshopTenantId !== tenantId)) throw new ForbiddenException('Sin acceso a ese enlace.');
  }
}
