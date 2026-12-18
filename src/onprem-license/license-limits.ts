import { OnpremLicense } from './license-format';

/**
 * Respuesta de límites para InOut en sitio: lo que vino de Authoriza local
 * (contrato y fechas, si respondió) con el plan reemplazado por el de la
 * licencia: sector, funciones f* y cantidades n*. Sin plazo de prueba ni
 * facturación: la vigencia la controla la licencia.
 */
export function limitsFromLicense<T extends { limits: any[] }>(license: OnpremLicense, base?: Partial<T> | null): T {
  return {
    contractId: base?.['contractId'] ?? '',
    startDate: base?.['startDate'] ?? license.validFrom,
    pendingUpgrade: undefined,
    ...(base || {}),
    packageName: license.packageName,
    isBillable: false,
    endDate: null,
    // Sin sector en la licencia (prueba): el que eligió el cliente al registrar su empresa
    businessSector: license.businessSector || base?.['businessSector'] || 'general',
    limits: license.limits
      .filter((l) => l.variableName !== 'nDiasUso')
      .map((l) => ({
        variableName: l.variableName,
        displayName: l.displayName || l.variableName,
        maxValue: Number(l.maxValue) || 0,
        targetApplication: 'Inout',
        limitType: l.limitType || (l.variableName.startsWith('f') ? 'feature' : 'quantity'),
      })),
  } as unknown as T;
}
