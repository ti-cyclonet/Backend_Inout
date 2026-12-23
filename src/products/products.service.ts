import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { applyVideoUrl } from '../common/product-video';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { Product } from './entities/product.entity';
import { ProductComposition } from './entities/product-composition.entity';
import { CompositionTwo } from './entities/composition-two.entity';
import { CompositionThree } from './entities/composition-three.entity';
import { ProductProduction } from './entities/product-production.entity';
import { Material } from '../materials/entities/material.entity';
import { MaterialImage } from '../materials/entities/material-image.entity';
import { CreateProductDto, CreatePresentationDto } from './dto/create-product.dto';
import { CloudinaryService } from 'src/cloudinary/cloudinary.service';
import { LimitEnforcementService } from 'src/usage-counters/limit-enforcement.service';
import { BusinessParamsService } from '../config/business-params.service';
import { convertUnits } from 'src/common/utils/unit-conversion';
import { MaterialT } from '../materials-t/entities/material-t.entity';
import { mapResaleItem } from '../common/resale';
import { resolveChoiceGroups } from './product-choices';
import { normalizeMarginPercent } from '../common/pricing-margin';
import { cleanLabel, nameWithLabel, presentationName } from './product-presentations';
import { legacyLeadHours } from '../common/lead-time';
import { applyCollectionVisibility } from '../collections/collection-visibility';
import { toPublicProduct } from './public-product';

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(ProductComposition)
    private compositionRepository: Repository<ProductComposition>,
    @InjectRepository(CompositionTwo)
    private compositionTwoRepository: Repository<CompositionTwo>,
    @InjectRepository(CompositionThree)
    private compositionThreeRepository: Repository<CompositionThree>,
    @InjectRepository(ProductProduction)
    private productionRepository: Repository<ProductProduction>,
    @InjectRepository(Material)
    private materialRepository: Repository<Material>,
    @InjectRepository(MaterialImage)
    private imageRepository: Repository<MaterialImage>,
    private dataSource: DataSource,
    private readonly cloudinaryService: CloudinaryService,
    private readonly limitEnforcementService: LimitEnforcementService,
    private readonly businessParamsService: BusinessParamsService,
  ) {}

  async create(createDto: CreateProductDto, tenantId: string): Promise<Product> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const code = await this.generateProductCode(tenantId);
      applyVideoUrl(createDto);
    const { composition, compositionTwo, compositionThree, images, categoryId, ...productData } = createDto;
      
      // Si el producto tiene costo y no tiene precio, sugerir precio con su margen
      // (el del producto, el de su categoría o el del período)
      let finalPrice = productData.fltPrice;
      const productCost = (createDto as any).fltCost || 0;
      const marginPercent = normalizeMarginPercent(productData.fltMarginPercent);
      if (productCost > 0 && (!finalPrice || finalPrice === 0)) {
        try {
          const categoryMargin = categoryId
            ? (await this.dataSource.query(`SELECT "fltMarginPercent" FROM manufacturing.categories WHERE id = $1 AND "tenantId" = $2`, [categoryId, tenantId]).catch(() => []))?.[0]?.fltMarginPercent ?? null
            : null;
          finalPrice = await this.businessParamsService.calculateSuggestedPrice(tenantId, productCost, { item: marginPercent, category: categoryMargin });
        } catch {
          finalPrice = productCost; // fallback: precio = costo
        }
      }

      const product = this.productRepository.create({
        ...productData,
        jsonChoiceGroups: resolveChoiceGroups(productData.jsonChoiceGroups),
        fltMarginPercent: marginPercent,
        // Minutos de fabricación: las horas enteras quedan de respaldo
        ...('intProductionLeadMinutes' in productData ? { intProductionLeadHours: legacyLeadHours(productData.intProductionLeadMinutes) } : {}),
        fltPrice: finalPrice || productData.fltPrice,
        strCode: code,
        strTenantId: tenantId,
        strName: productData.strName.toUpperCase(),
        intCategoryId: categoryId,
      });

      const savedProduct = await queryRunner.manager.save(product);

      // Save old composition (backward compatibility)
      if (composition && composition.length > 0) {
        const compositions = composition.map(comp =>
          this.compositionRepository.create({
            strProductId: savedProduct.strId,
            strMaterialId: comp.materialId,
            fltQuantity: comp.quantity,
          })
        );
        await queryRunner.manager.save(compositions);
      }

      // Save compositionTwo (MATERIALS -> PRODUCTS)
      if (compositionTwo && compositionTwo.length > 0) {
        const compositionsTwo = compositionTwo.map(comp =>
          this.compositionTwoRepository.create({
            strProductId: savedProduct.strId,
            strMaterialId: comp.componentMaterialId,
            fltQuantity: comp.quantity,
          })
        );
        await queryRunner.manager.save(compositionsTwo);
      }

      // Save compositionThree (MATERIALS-T -> PRODUCTS)
      if (compositionThree && compositionThree.length > 0) {
        const compositionsThree = compositionThree.map(comp =>
          this.compositionThreeRepository.create({
            strProductId: savedProduct.strId,
            strTransformedMaterialId: comp.componentTransformedMaterialId,
            fltQuantity: comp.quantity,
          })
        );
        await queryRunner.manager.save(compositionsThree);
      }

      // Save images - upload to Cloudinary if Base64
      if (images && images.length > 0) {
        for (const img of images) {
          let imageUrl = img.url;
          
          // Check if image is Base64
          if (imageUrl.startsWith('data:image')) {
            // Convert Base64 to Buffer
            const base64Data = imageUrl.split(',')[1];
            const buffer = Buffer.from(base64Data, 'base64');
            
            // Upload to Cloudinary
            const result = await this.cloudinaryService.uploadImageFromBuffer(buffer, 'InOut/products', tenantId);
            imageUrl = result.secure_url;
          }
          
          const image = this.imageRepository.create({
            strTenantId: tenantId,
            strEntityType: 'product',
            strEntityId: savedProduct.strId,
            strImageUrl: imageUrl,
            strStatus: 'active',
          });
          
          await queryRunner.manager.save(image);
        }
      }

      await queryRunner.commitTransaction();
      return savedProduct;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async findAllProducts(page: number = 1, limit: number = 50) {
    const [products, total] = await this.productRepository.findAndCount({
      take: limit,
      skip: (page - 1) * limit,
    });

    const productsWithImages = await Promise.all(
      products.map(async (product) => {
        const images = await this.imageRepository.find({
          where: {
            strEntityId: product.strId,
            strEntityType: 'product',
            strStatus: 'active'
          }
        });
        return {
          ...product,
          images: images.map(img => ({
            strId: img.strId,
            strImageUrl: img.strImageUrl
          }))
        };
      })
    );

    return {
      data: productsWithImages,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Vitrina general del MarketPlace: productos visibles de todas las tiendas,
   * con su tenant para que el front los agrupe/filtre por sector. Imágenes en
   * una sola consulta (antes era una por producto).
   */
  /**
   * Vitrina general (/marketplace/home): productos y materiales / materiales
   * compuestos de reventa que cada tienda marcó visibles en su propio
   * formulario («Mostrar en el catálogo del MarketPlace»). Antes solo traía
   * productos y los materiales de reventa no aparecían.
   */
  async findMarketplaceHome(maxItems = 500) {
    const products = await this.productRepository.find({
      where: { blnMarketplaceVisible: true },
      order: { strName: 'ASC' },
      take: maxItems,
    });
    const resale = await this.findResaleAcrossTenants(maxItems);
    const ids = products.map((p) => p.strId);
    const images = ids.length
      ? await this.imageRepository.find({
          where: { strEntityId: In(ids), strEntityType: 'product', strStatus: 'active' },
        })
      : [];
    const byProduct = new Map<string, { strId: string; strImageUrl: string }[]>();
    for (const img of images) {
      const list = byProduct.get(img.strEntityId) || [];
      list.push({ strId: img.strId, strImageUrl: img.strImageUrl });
      byProduct.set(img.strEntityId, list);
    }
    // Colecciones por temporada: fuera de sus fechas no se ven
    const visible = await applyCollectionVisibility(this.dataSource, products);
    const data = [...visible.map((p) => ({ ...toPublicProduct(p), itemType: 'product', images: byProduct.get(p.strId) || [] })), ...resale];
    return { data, total: data.length };
  }

  /** Reventa visible en el MarketPlace de todas las tiendas, con sus imágenes (una consulta por tipo). */
  private async findResaleAcrossTenants(maxItems: number) {
    const where = { blnForResale: true, blnMarketplaceVisible: true } as any;
    const [materials, materialsT] = await Promise.all([
      this.materialRepository.find({ where, order: { strName: 'ASC' }, take: maxItems }),
      this.dataSource.getRepository(MaterialT).find({ where, order: { strName: 'ASC' }, take: maxItems }),
    ]);
    const isActive = (m: { strStatus?: string }) => (m.strStatus || 'active').toLowerCase() === 'active';
    const imagesOf = async (ids: string[], entityType: string) => {
      const rows = ids.length
        ? await this.imageRepository.find({ where: { strEntityId: In(ids), strEntityType: entityType, strStatus: 'active' } })
        : [];
      const map = new Map<string, { strId: string; strImageUrl: string }[]>();
      for (const r of rows) map.set(r.strEntityId, [...(map.get(r.strEntityId) || []), { strId: r.strId, strImageUrl: r.strImageUrl }]);
      return map;
    };
    const mats = materials.filter(isActive);
    const matsT = materialsT.filter(isActive);
    const [imgM, imgT] = await Promise.all([imagesOf(mats.map((m) => m.strId), 'material'), imagesOf(matsT.map((m) => m.strId), 'material-t')]);
    return [
      ...mats.map((m) => mapResaleItem(m, 'material', imgM.get(m.strId) || [])),
      ...matsT.map((m) => mapResaleItem(m, 'material_t', imgT.get(m.strId) || [])),
    ];
  }

  async findAll(tenantId: string, page: number = 1, limit: number = 10) {
    const [products, total] = await this.productRepository.findAndCount({
      where: { strTenantId: tenantId },
      take: limit,
      skip: (page - 1) * limit,
    });

    const productsWithImages = await Promise.all(
      products.map(async (product) => {
        const images = await this.imageRepository.find({
          where: {
            strEntityId: product.strId,
            strEntityType: 'product',
            strStatus: 'active'
          }
        });
        return {
          ...product,
          images: images.map(img => ({
            strId: img.strId,
            strImageUrl: img.strImageUrl
          }))
        };
      })
    );

    return {
      data: productsWithImages,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /** Solo para el MarketPlace público: a diferencia de findAll() (panel
   * administrativo, que debe ver todo), aquí se excluyen los productos que el
   * tenant marcó como no visibles en su catálogo de venta online. */
  async findMarketplaceCatalog(tenantId: string, page: number = 1, limit: number = 10) {
    const [rows, total] = await this.productRepository.findAndCount({
      where: { strTenantId: tenantId, blnMarketplaceVisible: true },
      // La categoría (nombre) agrupa las secciones del menú de restaurante
      relations: { category: true },
      order: { strName: 'ASC' },
      take: limit,
      skip: (page - 1) * limit,
    });
    // Colecciones por temporada: fuera de sus fechas no se ven
    const products = await applyCollectionVisibility(this.dataSource, rows);

    const productsWithImages = await Promise.all(
      products.map(async (product) => {
        const images = await this.imageRepository.find({
          where: {
            strEntityId: product.strId,
            strEntityType: 'product',
            strStatus: 'active'
          }
        });
        return {
          ...toPublicProduct(product),
          images: images.map(img => ({
            strId: img.strId,
            strImageUrl: img.strImageUrl
          }))
        };
      })
    );

    return {
      data: productsWithImages,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Materiales y materiales compuestos habilitados para REVENTA, con precio y
   * stock expresados por presentación (ver mapResaleItem). onlyMarketplace
   * limita a los marcados como visibles en el MarketPlace público; Ventas y
   * Pedidos del panel ven todos los de reventa.
   */
  async findResaleItems(tenantId: string, onlyMarketplace = false) {
    const where: any = { strTenantId: tenantId, blnForResale: true };
    if (onlyMarketplace) where.blnMarketplaceVisible = true;

    const [materials, materialsT] = await Promise.all([
      this.materialRepository.find({ where, order: { strName: 'ASC' } }),
      this.dataSource.getRepository(MaterialT).find({ where, order: { strName: 'ASC' } }),
    ]);

    const isActive = (m: { strStatus?: string }) => (m.strStatus || 'active').toLowerCase() === 'active';
    const withImages = async (m: any, itemType: 'material' | 'material_t') => {
      const images = await this.imageRepository.find({
        where: {
          strEntityId: m.strId,
          strEntityType: itemType === 'material' ? 'material' : 'material-t',
          strStatus: 'active',
        },
      });
      return mapResaleItem(m, itemType, images.map((img) => ({ strId: img.strId, strImageUrl: img.strImageUrl })));
    };

    return Promise.all([
      ...materials.filter(isActive).map((m) => withImages(m, 'material')),
      ...materialsT.filter(isActive).map((m) => withImages(m, 'material_t')),
    ]);
  }

  /**
   * Nueva presentación de venta: copia el producto (datos, receta y fotos) con
   * stock en cero y lo une a su familia. El producto de origen queda como
   * principal si aún no tenía familia.
   */
  async createPresentation(id: string, dto: CreatePresentationDto, tenantId: string) {
    const label = cleanLabel(dto.label);
    if (!label) throw new BadRequestException('Escribe el nombre de la presentación (ej. 12 oz).');
    return this.dataSource.transaction(async (manager) => {
      const source = await manager.findOne(Product, { where: { strId: id, strTenantId: tenantId } });
      if (!source) throw new NotFoundException('Producto no encontrado');
      const groupId = source.strVariantGroupId || source.strId;
      const family = await manager.find(Product, { where: { strTenantId: tenantId, strVariantGroupId: groupId } });
      const sourceLabel = cleanLabel(dto.sourceLabel) || source.strVariantLabel;
      if (!sourceLabel) throw new BadRequestException(`Indica también la presentación de ${source.strName} (ej. 8 oz).`);
      const labels = [...family.filter((p) => p.strId !== source.strId).map((p) => p.strVariantLabel), sourceLabel]
        .map((l) => (l || '').toLowerCase());
      if (labels.includes(label.toLowerCase())) throw new BadRequestException(`Ya existe la presentación ${label}.`);

      // El origen entra a la familia (como principal si es la primera vez) y su
      // nombre lleva la presentación, para distinguirlas en ventas y pedidos
      source.strVariantGroupId = groupId;
      source.strVariantLabel = sourceLabel;
      source.strName = nameWithLabel(source.strName, sourceLabel).toUpperCase();
      await manager.save(source);

      const code = await this.generateProductCode(tenantId);
      const { strId, strCode, dtmCreationDate, category, ...data } = source as any;
      const copy = manager.create(Product, {
        ...data,
        strCode: code,
        strName: (dto.name?.trim() || presentationName(source.strName, sourceLabel, label)).toUpperCase(),
        strVariantGroupId: groupId,
        strVariantLabel: label,
        fltPrice: dto.price !== undefined ? Number(dto.price) : source.fltPrice,
        ingQuantity: 0,
        ingReservedStock: 0,
      });
      const saved = await manager.save(copy);

      const two = await manager.find(CompositionTwo, { where: { strProductId: source.strId } });
      if (two.length) {
        await manager.save(two.map((c) => manager.create(CompositionTwo, { strProductId: saved.strId, strMaterialId: c.strMaterialId, fltQuantity: c.fltQuantity })));
      }
      const three = await manager.find(CompositionThree, { where: { strProductId: source.strId } });
      if (three.length) {
        await manager.save(three.map((c) => manager.create(CompositionThree, { strProductId: saved.strId, strTransformedMaterialId: c.strTransformedMaterialId, fltQuantity: c.fltQuantity })));
      }
      const images = await manager.find(MaterialImage, { where: { strEntityId: source.strId, strEntityType: 'product', strStatus: 'active' } });
      if (images.length) {
        await manager.save(images.map((img) => manager.create(MaterialImage, {
          strTenantId: tenantId, strEntityType: 'product', strEntityId: saved.strId, strImageUrl: img.strImageUrl, strStatus: 'active',
        })));
      }
      return saved;
    });
  }

  /** Presentaciones de la familia del producto, de la más barata a la más cara. */
  async findPresentations(id: string, tenantId: string) {
    const product = await this.productRepository.findOne({ where: { strId: id, strTenantId: tenantId } });
    if (!product) throw new NotFoundException('Producto no encontrado');
    if (!product.strVariantGroupId) return [];
    const family = await this.productRepository.find({ where: { strTenantId: tenantId, strVariantGroupId: product.strVariantGroupId } });
    return family
      .sort((a, b) => Number(a.fltPrice) - Number(b.fltPrice))
      .map((p) => ({
        strId: p.strId, strCode: p.strCode, strName: p.strName, strVariantLabel: p.strVariantLabel,
        fltPrice: Number(p.fltPrice), ingQuantity: Number(p.ingQuantity), blnMarketplaceVisible: p.blnMarketplaceVisible,
        isMain: p.strId === p.strVariantGroupId,
      }));
  }

  async findOne(id: string, tenantId: string): Promise<Product> {
    const product = await this.productRepository.findOne({
      where: { strId: id, strTenantId: tenantId },
    });

    if (!product) {
      throw new NotFoundException(`Producto con id '${id}' no encontrado`);
    }

    return product;
  }

  async getComposition(productId: string) {
    return this.compositionRepository.find({
      where: { strProductId: productId },
    });
  }

  async getIngredients(productId: string) {
    const ingredients = [];

    // Obtener materiales simples (composition_two)
    const compositionTwo = await this.compositionTwoRepository.find({
      where: { strProductId: productId },
    });

    for (const comp of compositionTwo) {
      const material = await this.materialRepository.findOne({
        where: { strId: comp.strMaterialId },
      });

      if (material) {
        // La receta se define en la unidad de DESCARGA del material (ej. g),
        // pero el stock (ingQuantity) vive en su unidad de MEDIDA (ej. kg).
        const quantity = parseFloat(comp.fltQuantity.toString());
        const dischargeUnit = material.strDischargeUnit || material.strUnitMeasure;
        const quantityInStockUnit = convertUnits(quantity, dischargeUnit, material.strUnitMeasure, material.intPackSize);

        ingredients.push({
          name: material.strName,
          quantity,
          unit: dischargeUnit,
          quantityInStockUnit,
          stock: parseFloat(material.ingQuantity.toString()),
          stockUnit: material.strUnitMeasure,
          unitPrice: parseFloat(material.fltPrice.toString()),
          type: 'material',
        });
      }
    }

    // Obtener materiales transformados (composition_three)
    const compositionThree = await this.compositionThreeRepository.find({
      where: { strProductId: productId },
    });

    for (const comp of compositionThree) {
      const transformedMaterial = await this.dataSource
        .getRepository('MaterialT')
        .createQueryBuilder('mt')
        .where('mt.strId = :id', { id: comp.strTransformedMaterialId })
        .getOne();

      if (transformedMaterial) {
        const quantity = parseFloat(comp.fltQuantity.toString());
        const dischargeUnit = (transformedMaterial as any).strDischargeUnit || transformedMaterial.strUnitMeasure;
        const quantityInStockUnit = convertUnits(quantity, dischargeUnit, transformedMaterial.strUnitMeasure, (transformedMaterial as any).intPackSize);

        ingredients.push({
          name: transformedMaterial.strName,
          quantity,
          unit: dischargeUnit,
          quantityInStockUnit,
          stock: parseFloat(transformedMaterial.ingQuantity.toString()),
          stockUnit: transformedMaterial.strUnitMeasure,
          unitPrice: parseFloat(transformedMaterial.fltPrice.toString()),
          type: 'composite',
        });
      }
    }

    return ingredients;
  }

  /**
   * Registra un lote de producción. `options` es solo para uso interno (no
   * viene del cliente): la tienda que recibe una prenda de su taller enlazado
   * la registra al precio del taller y sin descontar materiales.
   */
  async createProduction(productionData: any, tenantId: string, options: { fixedUnitCost?: number; skipIngredients?: boolean } = {}) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const { productId, date, quantity } = productionData;

      // Obtener producto
      const product = await this.productRepository.findOne({
        where: { strId: productId, strTenantId: tenantId },
      });

      if (!product) {
        throw new NotFoundException('Producto no encontrado');
      }

      // Generar código de lote automáticamente
      const batchReference = await this.generateBatchCode(tenantId);

      // Calcular costo unitario basado en ingredientes (costo directo).
      // unitPrice está expresado por unidad de MEDIDA (stock), no por unidad
      // de descarga, así que el costo se calcula con quantityInStockUnit
      // (ya convertida) y no con quantity (tal como se definió la receta).
      const ingredients = await this.getIngredients(productId);
      let directCost = 0;
      ingredients.forEach(ing => {
        directCost += ing.quantityInStockUnit * ing.unitPrice;
      });

      // Mano de obra DIRECTA (opcional, por unidad): costo trazable a este
      // producto puntual, distinto de la nómina indirecta del overhead.
      directCost += parseFloat((product.fltDirectLaborCost || 0).toString());

      // Calcular costo indirecto por unidad (distribución de overhead mensual)
      let indirectCostPerUnit = 0;
      let overheadBreakdown = null;
      try {
        const overhead = await this.businessParamsService.getMonthlyOverhead(tenantId);
        if (overhead.total > 0) {
          // Obtener total de unidades producidas este mes
          const now = new Date();
          const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
          const result = await this.dataSource.query(
            `SELECT COALESCE(SUM("fltQuantity"), 0) as total
             FROM manufacturing.product_productions
             WHERE "strTenantId" = $1 AND "dtmDate" >= $2`,
            [tenantId, firstDayOfMonth.toISOString()],
          );
          const previousMonthlyUnits = parseFloat(result[0]?.total || '0');
          const totalMonthlyUnits = previousMonthlyUnits + parseFloat(quantity);

          if (totalMonthlyUnits > 0) {
            indirectCostPerUnit = overhead.total / totalMonthlyUnits;
          }
          overheadBreakdown = overhead.breakdown;
        }
      } catch (err) {
        // Si falla obtener overhead, continuar solo con costo directo
      }

      // Prenda del taller enlazado: cuesta lo que cobró el taller
      const unitCost = options.fixedUnitCost !== undefined ? options.fixedUnitCost : directCost + indirectCostPerUnit;

      // Registrar producción con el costo de fabricación
      const production = this.productionRepository.create({
        strTenantId: tenantId,
        strProductId: productId,
        dtmDate: date,
        fltQuantity: quantity,
        fltUnitPrice: unitCost,
        strBatchReference: batchReference,
      });
      await queryRunner.manager.save(production);

      // Actualizar stock y costo del producto
      product.ingQuantity = parseFloat(product.ingQuantity.toString()) + parseFloat(quantity);
      product.fltCost = unitCost;
      await queryRunner.manager.save(product);

      // Descontar ingredientes del stock
      const compositionTwo = options.skipIngredients ? [] : await this.compositionTwoRepository.find({
        where: { strProductId: productId },
      });

      for (const comp of compositionTwo) {
        // totalNeeded está en la unidad de DESCARGA del material (la de la receta).
        const totalNeeded = parseFloat(comp.fltQuantity.toString()) * parseFloat(quantity);

        // Obtener precio y unidades del material para convertir y registrar el movimiento
        const material = await queryRunner.manager.query(
          `SELECT "fltPrice", "strUnitMeasure", "strDischargeUnit", "intPackSize" FROM manufacturing.materials WHERE "strId" = $1`,
          [comp.strMaterialId]
        );
        const dischargeUnit = material[0]?.strDischargeUnit || material[0]?.strUnitMeasure;
        const totalNeededInStockUnit = convertUnits(totalNeeded, dischargeUnit, material[0]?.strUnitMeasure, material[0]?.intPackSize);

        await queryRunner.manager.query(
          `UPDATE manufacturing.materials SET "ingQuantity" = "ingQuantity" - $1, "dtmUpdateDate" = NOW() WHERE "strId" = $2`,
          [totalNeededInStockUnit, comp.strMaterialId]
        );

        // Registrar movimiento de inventario para materiales simples
        await queryRunner.manager.query(
          `INSERT INTO manufacturing.inventory_movements
           ("strTenantId", "strMaterialId", "strType", "strReason", "fltQuantity", "fltUnitPrice", "strReferenceId", "strNotes", "dtmDate")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            tenantId,
            comp.strMaterialId,
            'OUT',
            'PRODUCTION',
            totalNeededInStockUnit,
            material[0]?.fltPrice || 0,
            production.strId,
            `Salida para producción: ${product.strName} - Lote: ${batchReference}`,
            date
          ]
        );
      }

      const compositionThree = options.skipIngredients ? [] : await this.compositionThreeRepository.find({
        where: { strProductId: productId },
      });

      for (const comp of compositionThree) {
        // totalNeeded está en la unidad de DESCARGA del material compuesto.
        const totalNeeded = parseFloat(comp.fltQuantity.toString()) * parseFloat(quantity);

        const transformedMaterial = await queryRunner.manager.query(
          `SELECT "fltPrice", "strUnitMeasure", "strDischargeUnit", "intPackSize" FROM manufacturing."materials-t" WHERE "strId" = $1`,
          [comp.strTransformedMaterialId]
        );
        const dischargeUnit = transformedMaterial[0]?.strDischargeUnit || transformedMaterial[0]?.strUnitMeasure;
        const totalNeededInStockUnit = convertUnits(totalNeeded, dischargeUnit, transformedMaterial[0]?.strUnitMeasure, transformedMaterial[0]?.intPackSize);

        await queryRunner.manager.query(
          `UPDATE manufacturing."materials-t" SET "ingQuantity" = "ingQuantity" - $1, "dtmUpdateDate" = NOW() WHERE "strId" = $2`,
          [totalNeededInStockUnit, comp.strTransformedMaterialId]
        );

        await queryRunner.manager.query(
          `INSERT INTO manufacturing.inventory_movements
           ("strTenantId", "strTransformedMaterialId", "strType", "strReason", "fltQuantity", "fltUnitPrice", "strReferenceId", "strNotes", "dtmDate")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            tenantId,
            comp.strTransformedMaterialId,
            'OUT',
            'PRODUCTION',
            totalNeededInStockUnit,
            transformedMaterial[0]?.fltPrice || 0,
            production.strId,
            `Salida para producción: ${product.strName} - Lote: ${batchReference}`,
            date
          ]
        );
      }

      await queryRunner.commitTransaction();
      return {
        message: 'Producción registrada exitosamente',
        product,
        costBreakdown: {
          directCost: Math.round(directCost * 100) / 100,
          indirectCostPerUnit: Math.round(indirectCostPerUnit * 100) / 100,
          totalUnitCost: Math.round(unitCost * 100) / 100,
          overhead: overheadBreakdown,
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async getProductMovements(productId: string) {
    const productions = await this.productionRepository.find({
      where: { strProductId: productId },
      order: { dtmCreationDate: 'DESC' },
    });

    return productions.map(prod => ({
      dtmDate: prod.dtmDate,
      dtmCreationDate: prod.dtmCreationDate,
      fltQuantity: prod.fltQuantity,
      fltUnitPrice: prod.fltUnitPrice,
      fltPrice: parseFloat(prod.fltQuantity.toString()) * parseFloat(prod.fltUnitPrice.toString()),
      strNotes: prod.strBatchReference ? `Lote: ${prod.strBatchReference}` : 'Producción',
    }));
  }

  async update(id: string, updateDto: any, tenantId: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      applyVideoUrl(updateDto);
    const { compositionTwo, compositionThree, images, categoryId, ...productData } = updateDto;

      const product = await this.productRepository.findOne({
        where: { strId: id, strTenantId: tenantId }
      });

      if (!product) {
        throw new NotFoundException(`Producto con id '${id}' no encontrado`);
      }

      // Update product data
      Object.assign(product, {
        ...productData,
        ...('jsonChoiceGroups' in productData ? { jsonChoiceGroups: resolveChoiceGroups(productData.jsonChoiceGroups) } : {}),
        ...('fltMarginPercent' in productData ? { fltMarginPercent: normalizeMarginPercent(productData.fltMarginPercent) } : {}),
        ...('intProductionLeadMinutes' in productData ? { intProductionLeadHours: legacyLeadHours(productData.intProductionLeadMinutes) } : {}),
        strName: productData.strName?.toUpperCase() || product.strName,
        intCategoryId: categoryId || product.intCategoryId
      });
      await queryRunner.manager.save(product);

      // Update compositionTwo
      if (compositionTwo) {
        await queryRunner.manager.delete(CompositionTwo, { strProductId: id });
        if (compositionTwo.length > 0) {
          const compositionsTwo = compositionTwo.map((comp: any) =>
            this.compositionTwoRepository.create({
              strProductId: id,
              strMaterialId: comp.componentMaterialId,
              fltQuantity: comp.quantity,
            })
          );
          await queryRunner.manager.save(compositionsTwo);
        }
      }

      // Update compositionThree
      if (compositionThree) {
        await queryRunner.manager.delete(CompositionThree, { strProductId: id });
        if (compositionThree.length > 0) {
          const compositionsThree = compositionThree.map((comp: any) =>
            this.compositionThreeRepository.create({
              strProductId: id,
              strTransformedMaterialId: comp.componentTransformedMaterialId,
              fltQuantity: comp.quantity,
            })
          );
          await queryRunner.manager.save(compositionsThree);
        }
      }

      // Update images
      if (images) {
        await queryRunner.manager.delete(this.imageRepository.target, {
          strEntityId: id,
          strEntityType: 'product'
        });

        for (const img of images) {
          let imageUrl = img.url;
          
          if (imageUrl.startsWith('data:image')) {
            const base64Data = imageUrl.split(',')[1];
            const buffer = Buffer.from(base64Data, 'base64');
            const result = await this.cloudinaryService.uploadImageFromBuffer(buffer, 'InOut/products', tenantId);
            imageUrl = result.secure_url;
          }
          
          const image = this.imageRepository.create({
            strTenantId: tenantId,
            strEntityType: 'product',
            strEntityId: id,
            strImageUrl: imageUrl,
            strStatus: 'active',
          });
          
          await queryRunner.manager.save(image);
        }
      }

      await queryRunner.commitTransaction();
      return product;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async remove(id: string, tenantId: string) {
    const product = await this.findOne(id, tenantId);
    await this.productRepository.remove(product);
    await this.limitEnforcementService.decrement(tenantId, 'nProductos');
    return { message: `Producto eliminado exitosamente` };
  }

  private async generateProductCode(tenantId: string): Promise<string> {
    const prefix = await this.getContractPrefix(tenantId);
    
    const lastProduct = await this.productRepository
      .createQueryBuilder('product')
      .where('product.strTenantId = :tenantId', { tenantId })
      .andWhere('product.strCode IS NOT NULL')
      .andWhere('product.strCode LIKE :pattern', { pattern: `${prefix}-P-%` })
      .orderBy('product.strCode', 'DESC')
      .getOne();

    let nextNumber = 1;
    if (lastProduct && lastProduct.strCode) {
      const lastNumber = parseInt(lastProduct.strCode.split('-')[2]);
      nextNumber = lastNumber + 1;
    }

    return `${prefix}-P-${nextNumber.toString().padStart(5, '0')}`;
  }

  private async getContractPrefix(tenantId: string): Promise<string> {
    try {
      const authorizaUrl = process.env.AUTHORIZA_API_URL || process.env.AUTHORIZA_URL || 'http://localhost:3000';
      const response = await fetch(`${authorizaUrl}/api/contracts/tenant/${tenantId}`);
      
      if (response.ok) {
        const contract = await response.json();
        if (!contract.codePrefix) {
          throw new NotFoundException('Prefijo del contrato no configurado');
        }
        return contract.codePrefix;
      }
    } catch (error) {
      console.error('Error obteniendo prefijo del contrato:', error);
    }
    
    throw new NotFoundException('No se pudo obtener el prefijo del contrato');
  }

  private async generateBatchCode(tenantId: string): Promise<string> {
    const prefix = await this.getContractPrefix(tenantId);
    
    const lastProduction = await this.productionRepository
      .createQueryBuilder('production')
      .where('production.strTenantId = :tenantId', { tenantId })
      .andWhere('production.strBatchReference IS NOT NULL')
      .andWhere('production.strBatchReference LIKE :pattern', { pattern: `${prefix}-L-%` })
      .orderBy('production.strBatchReference', 'DESC')
      .getOne();

    let nextNumber = 1;
    if (lastProduction && lastProduction.strBatchReference) {
      const lastNumber = parseInt(lastProduction.strBatchReference.split('-')[2]);
      nextNumber = lastNumber + 1;
    }

    return `${prefix}-L-${nextNumber.toString().padStart(5, '0')}`;
  }

  async updateStock(productId: string, quantity: number, tenantId: string) {
    const product = await this.productRepository.findOne({
      where: { strId: productId, strTenantId: tenantId },
    });

    if (!product) {
      return { message: 'Producto no encontrado, stock no actualizado', productId };
    }

    product.ingQuantity = quantity;
    await this.productRepository.save(product);
    
    return { message: 'Stock actualizado exitosamente', product };
  }

  async getStockAlerts(tenantId: string) {
    // Get products with low stock
    const products = await this.productRepository
      .createQueryBuilder('product')
      .where('product.strTenantId = :tenantId', { tenantId })
      .andWhere('product.ingStockMin IS NOT NULL')
      .andWhere('product.ingStockMin > 0')
      .andWhere('product.ingQuantity < product.ingStockMin')
      .getMany();

    // Get materials with low stock
    const materials = await this.materialRepository
      .createQueryBuilder('material')
      .where('material.strTenantId = :tenantId', { tenantId })
      .andWhere('material.dtmDeletedAt IS NULL')
      .andWhere('material.ingMinStock IS NOT NULL')
      .andWhere('material.ingMinStock > 0')
      .andWhere('material.ingQuantity < material.ingMinStock')
      .getMany();

    const productAlerts = products.map(p => ({
      id: p.strId,
      code: p.strCode,
      name: p.strName,
      type: 'product' as const,
      currentStock: parseFloat(p.ingQuantity?.toString() || '0'),
      minStock: parseFloat(p.ingStockMin?.toString() || '0'),
      maxStock: parseFloat(p.ingStockMax?.toString() || '0'),
      unit: p.strMeasurementUnit,
      severity: parseFloat(p.ingQuantity?.toString() || '0') === 0 ? 'critical' : 'warning',
    }));

    const materialAlerts = materials.map(m => ({
      id: m.strId,
      code: m.strCode,
      name: m.strName,
      type: 'material' as const,
      currentStock: parseFloat(m.ingQuantity?.toString() || '0'),
      minStock: parseFloat(m.ingMinStock?.toString() || '0'),
      maxStock: parseFloat(m.ingMaxStock?.toString() || '0'),
      unit: m.strUnitMeasure,
      severity: parseFloat(m.ingQuantity?.toString() || '0') === 0 ? 'critical' : 'warning',
    }));

    return {
      data: [...productAlerts, ...materialAlerts],
      totalAlerts: productAlerts.length + materialAlerts.length,
      criticalCount: [...productAlerts, ...materialAlerts].filter(a => a.severity === 'critical').length,
      warningCount: [...productAlerts, ...materialAlerts].filter(a => a.severity === 'warning').length,
    };
  }

  /** Líneas de receta (materiales) de los productos del tenant. Antes devolvía las de todos los tenants. */
  async getCompositionTwo(tenantId: string) {
    return this.compositionTwoRepository
      .createQueryBuilder('c')
      .innerJoin(Product, 'p', 'p.strId = c.strProductId')
      .where('p.strTenantId = :tenantId', { tenantId })
      .getMany();
  }

  async getCompositionTwoByProduct(productId: string) {
    return this.compositionTwoRepository.find({
      where: { strProductId: productId }
    });
  }

  /** Líneas de receta (materiales compuestos) de los productos del tenant. */
  async getCompositionThree(tenantId: string) {
    return this.compositionThreeRepository
      .createQueryBuilder('c')
      .innerJoin(Product, 'p', 'p.strId = c.strProductId')
      .where('p.strTenantId = :tenantId', { tenantId })
      .getMany();
  }

  async getCompositionThreeByProduct(productId: string) {
    return this.compositionThreeRepository.find({
      where: { strProductId: productId }
    });
  }

  async uploadImages(productId: string, files: Express.Multer.File[], tenantId: string) {
    const product = await this.productRepository.findOne({
      where: { strId: productId, strTenantId: tenantId },
    });

    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }

    const uploadedImages = [];
    
    for (const file of files) {
      const result = await this.cloudinaryService.uploadImageFromBuffer(file.buffer, '/InOut/products', tenantId);
      
      const image = this.imageRepository.create({
        strTenantId: tenantId,
        strEntityType: 'product',
        strEntityId: productId,
        strImageUrl: result.secure_url,
        strStatus: 'active',
      });
      
      const savedImage = await this.imageRepository.save(image);
      uploadedImages.push(savedImage);
    }

    return { message: 'Imágenes subidas exitosamente', images: uploadedImages };
  }
}
