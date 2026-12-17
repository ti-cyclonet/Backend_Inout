import { MODULES, PLAN_FEATURES, normalizeSector, resolveModules, validateModuleChange } from './business-modules.catalog';

describe('Funciones de mi negocio', () => {
  const on = (r: ReturnType<typeof resolveModules>) => r.modules.filter((m) => m.enabled).map((m) => m.key);
  const keys = (r: ReturnType<typeof resolveModules>) => r.modules.map((m) => m.key);
  const COMMON = ['cash', 'sellers', 'commissions', 'credit', 'combos', 'giftCards', 'loyalty', 'payables', 'delivery'];

  it('mesas y cocina se ofrecen solo a restaurantes', () => {
    const rest = resolveModules('restaurant');
    expect(rest.kitchenLabel).toBe('Cocina');
    expect(keys(rest)).toEqual(expect.arrayContaining(['kitchen', 'tables']));
    for (const s of ['fashion', 'health', 'manufacturing', 'general']) {
      expect(keys(resolveModules(s))).not.toContain('kitchen');
      expect(keys(resolveModules(s))).not.toContain('tables');
    }
    expect(validateModuleChange('tables', true, {}, 'health')).toMatch(/no aplica/);
    expect(validateModuleChange('kitchen', true, {}, 'restaurant')).toEqual({ key: 'kitchen', enabled: true });
  });

  it('lo que ya existía sigue activo para todos; lotes viene activo en droguerías', () => {
    for (const s of ['general', 'hardware', 'services', 'health']) {
      expect(on(resolveModules(s))).toEqual(expect.arrayContaining(COMMON));
    }
    expect(on(resolveModules('health'))).toContain('lots');
    expect(on(resolveModules('fashion'))).not.toContain('lots');
    expect(resolveModules('fashion').modules.find((m) => m.key === 'lots')).toMatchObject({ enabled: false, recommended: false, inPlan: true });
  });

  it('lo que el negocio cambió manda sobre el sector', () => {
    const r = resolveModules('fashion', { lots: true, credit: false });
    expect(on(r)).toContain('lots');
    expect(on(r)).not.toContain('credit');
    expect(r.modules.find((m) => m.key === 'lots')).toMatchObject({ custom: true });
  });

  it('el plan manda: una función que no trae queda con candado', () => {
    const r = resolveModules('health', { lots: true }, { plan: { fLotes: 0, fCredito: 1 } });
    expect(r.modules.find((m) => m.key === 'lots')).toMatchObject({ enabled: false, inPlan: false, blockedReason: expect.stringMatching(/plan no incluye/) });
    expect(r.modules.find((m) => m.key === 'credit')).toMatchObject({ enabled: true, inPlan: true });
    // Variable no definida en el paquete: incluida
    expect(r.modules.find((m) => m.key === 'cash')).toMatchObject({ enabled: true, inPlan: true });
    expect(validateModuleChange('lots', true, { plan: { fLotes: 0 } }, 'health')).toMatch(/plan no incluye/);
    // Apagar siempre se puede
    expect(validateModuleChange('lots', false, { plan: { fLotes: 0 } }, 'health')).toEqual({ key: 'lots', enabled: false });
  });

  it('comisiones necesita vendedores', () => {
    const r = resolveModules('general', { sellers: false });
    expect(r.modules.find((m) => m.key === 'commissions')).toMatchObject({ enabled: false, blockedReason: expect.stringMatching(/vendedor/) });
  });

  it('cocina oculta: sin mesas ni reservas, pero con pantalla de cocina', () => {
    const r = resolveModules('restaurant', { tables: true, kitchen: true }, { deliveryOnly: true });
    expect(r.modules.find((m) => m.key === 'tables')).toMatchObject({ enabled: false, blockedReason: expect.stringMatching(/cocina oculta/) });
    expect(r.modules.find((m) => m.key === 'kitchen')).toMatchObject({ enabled: true, blockedReason: null });
  });

  it('cada función tiene su variable de plan con nombre', () => {
    for (const m of MODULES) expect(PLAN_FEATURES[m.plan]).toBeTruthy();
  });

  it('valida el cambio y el sector', () => {
    expect(validateModuleChange('nada', true)).toMatch(/desconocida/);
    expect(validateModuleChange('cash', 'si')).toMatch(/activa/);
    expect(normalizeSector(' Restaurant ')).toBe('restaurant');
    expect(normalizeSector(null)).toBe('general');
  });
});
