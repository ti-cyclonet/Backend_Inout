import { BadRequestException, Body, Controller, Get, NotFoundException, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { onpremLicense, LicenseState } from './onprem-license';
import { SkipOnpremLicense } from './onprem-license.guard';

function view(state: LicenseState) {
  const l = state.license;
  return {
    edition: 'onprem',
    valid: state.valid,
    code: state.code ?? null,
    message: state.message ?? null,
    daysLeft: state.daysLeft ?? null,
    installationCode: state.installationCode ?? null,
    license: l
      ? {
          licenseId: l.licenseId,
          customerName: l.customerName,
          contractCode: l.contractCode,
          packageName: l.packageName,
          businessSector: l.businessSector,
          validFrom: l.validFrom,
          validUntil: l.validUntil,
          issuedAt: l.issuedAt,
          trial: !!l.trial,
          installationCode: l.installationCode ?? null,
        }
      : null,
  };
}

/** Licencia de InOut en sitio: consultar el estado e instalar el archivo nuevo. */
@Controller('onprem-license')
@SkipOnpremLicense()
@UseGuards(JwtAuthGuard, RolesGuard)
export class OnpremLicenseController {
  @Get('status')
  @Roles('admin', 'operator', 'viewer', 'kitchen')
  status() {
    if (!onpremLicense.isOnprem()) return { edition: 'cloud', valid: true };
    return view(onpremLicense.state());
  }

  /** Solo el administrador: recibe el contenido del archivo .lic. */
  @Post()
  @Roles('admin')
  install(@Body() body: { license?: string }) {
    if (!onpremLicense.isOnprem()) throw new NotFoundException();
    if (!body?.license || typeof body.license !== 'string' || body.license.length > 100_000) {
      throw new BadRequestException('Adjunta el archivo de licencia (.lic).');
    }
    try {
      return view(onpremLicense.install(body.license));
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
