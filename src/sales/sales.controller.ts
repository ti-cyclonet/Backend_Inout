import { ModuleGuard, RequireModule } from '../business-modules/module.guard';
import { Controller, Get, Post, Patch, Put, Body, Param, Query, Req, UseGuards, UseInterceptors, Res, NotFoundException, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request, Response } from 'express';
import { SalesService } from './sales.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { SaleReceiptMailService } from './sale-receipt-mail.service';
import { PROOF_MAX_BYTES, SalePaymentProofService } from './sale-payment-proof.service';
import { CreateSaleDto, SellerSettingDto, SendReceiptEmailDto, UpdateSaleSellerDto, VoidSaleDto } from './dto/create-sale.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { GetTenantId } from '../common/decorators/get-tenant-id.decorator';
import { CheckLimit } from '../usage-counters/decorators/check-limit.decorator';
import { LimitEnforcementGuard } from '../usage-counters/guards/limit-enforcement.guard';
import { UsageWarningInterceptor } from '../usage-counters/interceptors/usage-warning.interceptor';
import { Roles } from '../auth/decorators/roles.decorator';
import { LimitEnforcementService } from '../usage-counters/limit-enforcement.service';

/** Quién consulta: el administrador ve utilidad, comisiones y metas de todos. */
function viewerOf(req: Request): { id: string | null; isAdmin: boolean } {
  const u: any = req.user || {};
  return { id: u.id || u.sub || null, isAdmin: ['admin', 'adminInout'].includes(String(u.role || '')) };
}

@Controller('sales')
export class SalesController {
  constructor(
    private readonly salesService: SalesService,
    private readonly invoicePdfService: InvoicePdfService,
    private readonly receiptMail: SaleReceiptMailService,
    private readonly paymentProof: SalePaymentProofService,
    private readonly limits: LimitEnforcementService,
  ) {}

  /** Volante del datáfono / comprobante del pago (foto y referencia), opcional. */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Post(':id/payment-proof')
  @Roles('admin', 'operator')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: PROOF_MAX_BYTES + 1, files: 1 } }))
  attachPaymentProof(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @Body('reference') reference: string, @GetTenantId() tenantId: string) {
    return this.paymentProof.attach(tenantId, id, file, reference);
  }

  /** Envía al cliente el comprobante (tiquete en PDF, generado por la app) por correo. */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Post(':id/receipt-email')
  @Roles('admin', 'operator')
  sendReceiptEmail(@Param('id') id: string, @Body() dto: SendReceiptEmailDto, @GetTenantId() tenantId: string) {
    return this.receiptMail.send(tenantId, id, dto.email, dto.pdfBase64);
  }

  @UseGuards(JwtAuthGuard, RolesGuard, LimitEnforcementGuard)
  @Post()
  @CheckLimit('nVentas')
  @UseInterceptors(UsageWarningInterceptor)
  @Roles('admin', 'operator')
  async create(@Body() createDto: CreateSaleDto, @GetTenantId() tenantId: string, @Req() req: Request) {
    // Vender a crédito requiere la función del plan
    if (createDto.paymentType === 'CREDITO') await this.limits.assertFeature(tenantId, 'fCredito');
    return this.salesService.create(createDto, tenantId, (req.user as any)?.id || null, (req.user as any)?.email || null);
  }

  /** ?anuladas=1 incluye las ventas anuladas (solo la lista de ventas las muestra). */
  @UseGuards(JwtAuthGuard)
  @Get()
  findAll(@GetTenantId() tenantId: string, @Query('anuladas') anuladas?: string) {
    return this.salesService.findAll(tenantId, anuladas === '1' || anuladas === 'true');
  }

  /** Anular una venta registrada por error: devuelve el stock. Solo administrador. */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Post(':id/void')
  @Roles('admin')
  voidSale(@Param('id') id: string, @Body() dto: VoidSaleDto, @GetTenantId() tenantId: string, @Req() req: Request) {
    return this.salesService.voidSale(tenantId, id, dto.reason, (req.user as any)?.email);
  }

  /** Ventas por vendedor en un período (?from=YYYY-MM-DD&to=YYYY-MM-DD; por defecto, el mes en curso). */
  @UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
  @RequireModule('sellers')
  @Get('by-seller')
  @Roles('admin', 'operator', 'viewer')
  bySeller(@GetTenantId() tenantId: string, @Req() req: Request, @Query('from') from?: string, @Query('to') to?: string) {
    return this.salesService.sellerReport(tenantId, from, to, viewerOf(req));
  }

  /** Comisión y meta mensual por vendedor, y la meta del negocio (sellerId NEGOCIO). */
  @UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
  @RequireModule('commissions')
  @Get('seller-settings')
  @Roles('admin', 'operator', 'viewer')
  sellerSettings(@GetTenantId() tenantId: string, @Req() req: Request) {
    return this.salesService.sellerSettings(tenantId, viewerOf(req));
  }

  @UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
  @RequireModule('commissions')
  @Put('seller-settings/:sellerId')
  @Roles('admin')
  saveSellerSetting(@GetTenantId() tenantId: string, @Param('sellerId') sellerId: string, @Body() dto: SellerSettingDto, @Req() req: Request) {
    return this.salesService.saveSellerSetting(tenantId, sellerId, dto, (req.user as any)?.email || null);
  }

  /** Corregir el vendedor de una venta. Solo administrador. */
  @UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
  @RequireModule('sellers')
  @Patch(':id/seller')
  @Roles('admin')
  updateSeller(@Param('id') id: string, @Body() dto: UpdateSaleSellerDto, @GetTenantId() tenantId: string) {
    return this.salesService.updateSeller(tenantId, id, dto.sellerId, dto.sellerName);
  }

  @UseGuards(JwtAuthGuard)
  @Get('stats')
  getStats(@GetTenantId() tenantId: string) {
    return this.salesService.getStats(tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('chart-data')
  getChartData(@GetTenantId() tenantId: string) {
    return this.salesService.getChartData(tenantId);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/invoice-pdf')
  async getInvoicePdf(
    @Param('id') id: string,
    @GetTenantId() tenantId: string,
    @Res() res: Response,
  ) {
    try {
      const pdfBuffer = await this.invoicePdfService.generateInvoicePdf(id, tenantId);

      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="factura-${id}.pdf"`,
        'Content-Length': pdfBuffer.length,
      });

      res.end(pdfBuffer);
    } catch (error) {
      throw new NotFoundException('No se pudo generar la factura PDF');
    }
  }

  /** Ventas de un producto del negocio (con cliente y ganancia): nunca sin sesión. */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('product/:productId')
  @Roles('admin', 'operator', 'viewer')
  findByProduct(@Param('productId') productId: string, @GetTenantId() tenantId: string) {
    return this.salesService.findByProduct(tenantId, productId);
  }
}
