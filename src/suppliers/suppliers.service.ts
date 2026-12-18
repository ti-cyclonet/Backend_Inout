import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Supplier } from './entities/supplier.entity';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/create-supplier.dto';
import { CommonService } from '../common/common.service';
import { LimitEnforcementService } from '../usage-counters/limit-enforcement.service';

@Injectable()
export class SuppliersService {
  constructor(
    @InjectRepository(Supplier)
    private supplierRepository: Repository<Supplier>,
    private commonService: CommonService,
    private readonly limitEnforcementService: LimitEnforcementService,
  ) {}

  async findAll(tenantId: string): Promise<Supplier[]> {
    return this.supplierRepository.find({
      where: { strTenantId: tenantId, strStatus: 'active' },
      order: { strName: 'ASC' },
    });
  }

  async create(createSupplierDto: CreateSupplierDto, tenantId: string): Promise<Supplier> {
    // Generar código autoincremental
    const code = await this.generateSupplierCode(tenantId);

    const supplier = this.supplierRepository.create({
      strCode: code,
      strName: createSupplierDto.name,
      strContactName: createSupplierDto.contactName,
      strAddress: createSupplierDto.address,
      strDocumentType: createSupplierDto.documentType,
      strDocumentNumber: createSupplierDto.documentNumber,
      strContactEmail: createSupplierDto.contactEmail,
      strContactPhone: createSupplierDto.contactPhone,
      strStatus: createSupplierDto.status || 'active',
      strTenantId: tenantId,
      intPaymentTermDays: createSupplierDto.paymentTermDays ?? 0,
      strCity: createSupplierDto.city?.trim() || null,
      strNotes: createSupplierDto.notes?.trim() || null,
      blnRequiresSupportDoc: !!createSupplierDto.requiresSupportDoc,
      jsnWithholdingConceptIds: createSupplierDto.withholdingConceptIds?.length ? [...new Set(createSupplierDto.withholdingConceptIds)] : null,
    });

    return this.supplierRepository.save(supplier);
  }

  /** Edita los datos del proveedor (el plazo nuevo aplica a las facturas que se registren desde ahora). */
  async update(id: string, dto: UpdateSupplierDto, tenantId: string): Promise<Supplier> {
    const supplier = await this.supplierRepository.findOne({ where: { strId: id, strTenantId: tenantId } });
    if (!supplier || supplier.strStatus !== 'active') throw new NotFoundException(`Proveedor con id '${id}' no encontrado`);
    const text = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);
    if (dto.name !== undefined) {
      if (!dto.name.trim()) throw new BadRequestException('El nombre del proveedor es obligatorio.');
      supplier.strName = dto.name.trim();
    }
    if (dto.contactName !== undefined) {
      if (!dto.contactName.trim()) throw new BadRequestException('El nombre del contacto es obligatorio.');
      supplier.strContactName = dto.contactName.trim();
    }
    const map: [keyof UpdateSupplierDto, keyof Supplier][] = [
      ['address', 'strAddress'], ['documentType', 'strDocumentType'], ['documentNumber', 'strDocumentNumber'],
      ['contactEmail', 'strContactEmail'], ['contactPhone', 'strContactPhone'], ['city', 'strCity'], ['notes', 'strNotes'],
    ];
    for (const [from, to] of map) {
      const v = text(dto[from] as string | undefined);
      if (v !== undefined) (supplier as any)[to] = v;
    }
    if (dto.paymentTermDays !== undefined) supplier.intPaymentTermDays = dto.paymentTermDays;
    if (dto.requiresSupportDoc !== undefined) supplier.blnRequiresSupportDoc = dto.requiresSupportDoc;
    if (dto.withholdingConceptIds !== undefined) supplier.jsnWithholdingConceptIds = dto.withholdingConceptIds.length ? [...new Set(dto.withholdingConceptIds)] : null;
    return this.supplierRepository.save(supplier);
  }

  private async generateSupplierCode(tenantId: string): Promise<string> {
    const prefix = await this.commonService.getClientPrefix(tenantId);
    const lastSupplier = await this.supplierRepository
      .createQueryBuilder('supplier')
      .where('supplier.strTenantId = :tenantId', { tenantId })
      .andWhere('supplier.strCode LIKE :pattern', { pattern: `${prefix}-S-%` })
      .orderBy('supplier.strCode', 'DESC')
      .getOne();

    let nextNumber = 1;
    if (lastSupplier && lastSupplier.strCode) {
      const match = lastSupplier.strCode.match(/-S-(\d+)$/);
      if (match) {
        nextNumber = parseInt(match[1], 10) + 1;
      }
    }

    return `${prefix}-S-${nextNumber.toString().padStart(5, '0')}`;
  }

  async remove(id: string, tenantId: string): Promise<{ message: string }> {
    const supplier = await this.supplierRepository.findOne({
      where: { strId: id, strTenantId: tenantId },
    });

    if (!supplier) {
      throw new NotFoundException(`Proveedor con id '${id}' no encontrado`);
    }

    supplier.strStatus = 'inactive';
    await this.supplierRepository.save(supplier);
    await this.limitEnforcementService.decrement(tenantId, 'nProveedores');
    return { message: 'Proveedor eliminado exitosamente' };
  }
}
