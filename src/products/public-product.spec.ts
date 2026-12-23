import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ProductsService } from './products.service';
import { PUBLIC_PRODUCT_FIELDS } from './public-product';
import { SalesController } from '../sales/sales.controller';
import { SalesService } from '../sales/sales.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

const PRIVATE = ['fltCost', 'fltDirectLaborCost', 'fltMarginPercent', 'ingStockMin', 'ingStockMax', 'strSupplierLinkId', 'strSupplierProductId'];

const product = {
  strId: 'p1', strTenantId: 't1', strCode: 'C1', strName: 'Capacitor', strBrand: null, strDescription: 'x', fltPrice: 20000,
  fltCost: 11111, fltDirectLaborCost: 2222, fltMarginPercent: 33, ingQuantity: 5, ingReservedStock: 1, ingStockMin: 2, ingStockMax: 9,
  strMeasurementUnit: 'und', strLocation: 'Local', strStatus: 'active', intCategoryId: 7, blnMarketplaceVisible: true, strVideoUrl: null,
  strSupplierLinkId: 'prov', strSupplierProductId: 'prov-p', strCollectionId: 'c1', blnMadeToOrder: false,
  intProductionLeadHours: null, intProductionLeadMinutes: 30, intUnitsPerBatch: 1, strVariantGroupId: null, strVariantLabel: null,
  jsonChoiceGroups: null, dtmCreationDate: new Date(), campoNuevo: 'secreto',
  category: { id: 7, name: 'Repuestos', code: 'R', tenantId: 't1', fltMarginPercent: 44 },
};
const collection = { id: 'c1', name: 'Diciembre', startsAt: new Date(Date.now() - 864e5), endsAt: null, status: 'active' };

function service() {
  const s: any = Object.create(ProductsService.prototype);
  s.productRepository = { find: async () => [product], findAndCount: async () => [[product], 1] };
  s.imageRepository = { find: async () => [{ strId: 'i1', strEntityId: 'p1', strImageUrl: 'http://foto' }] };
  s.materialRepository = { find: async () => [] };
  s.dataSource = { getRepository: (e: any) => ({ find: async () => (e.name === 'Collection' ? [collection] : []) }) };
  return s as ProductsService;
}

/** Nombres de todos los campos de la respuesta, a cualquier profundidad. */
const keysOf = (v: any): string[] =>
  Array.isArray(v) ? v.flatMap(keysOf) : v && typeof v === 'object' && !(v instanceof Date) ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]) : [];

describe('datos públicos de la tienda en línea', () => {
  it.each([
    ['la vitrina general', () => service().findMarketplaceHome()],
    ['el catálogo de una tienda', () => service().findMarketplaceCatalog('t1', 1, 1000)],
  ])('%s no publica costos, márgenes ni proveedores', async (_name, load) => {
    const { data, total } = await load();
    expect(total).toBe(1);
    const keys = keysOf(data);
    for (const field of [...PRIVATE, 'campoNuevo']) expect(keys).not.toContain(field);
    // Y conserva lo que la tienda necesita
    for (const field of PUBLIC_PRODUCT_FIELDS) expect(data[0]).toHaveProperty(field);
    expect(data[0]).toMatchObject({
      strName: 'Capacitor', fltPrice: 20000, category: { id: 7, name: 'Repuestos' },
      collection: { id: 'c1', name: 'Diciembre' }, images: [{ strId: 'i1', strImageUrl: 'http://foto' }],
    });
  });

  it('las ventas de un producto piden sesión y son solo del negocio', async () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, SalesController.prototype.findByProduct)).toContain(JwtAuthGuard);
    const s: any = Object.create(SalesService.prototype);
    s.saleRepository = { find: jest.fn(async () => []) };
    await s.findByProduct('t1', 'p1');
    expect(s.saleRepository.find.mock.calls[0][0].where).toMatchObject({ strTenantId: 't1', strProductId: 'p1' });
  });
});
