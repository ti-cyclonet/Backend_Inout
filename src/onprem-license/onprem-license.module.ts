import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { OnpremLicenseController } from './onprem-license.controller';
import { OnpremLicenseGuard } from './onprem-license.guard';

@Module({
  controllers: [OnpremLicenseController],
  providers: [{ provide: APP_GUARD, useClass: OnpremLicenseGuard }],
})
export class OnpremLicenseModule {}
