/**
 * Funciones de mi negocio: módulos que cada negocio activa o apaga en
 * Configuración. Funciones puras.
 *
 * Tres capas deciden si una función se usa:
 * - `sectors`: tipos de negocio a los que se le ofrece ('all' = todos). Fuera
 *   de ellos no aparece ni se puede activar (p. ej. mesas: solo restaurantes).
 * - `plan`: variable «feature» del paquete en Authoriza (p. ej. 'fLotes'). Si
 *   el plan la trae en 0, la función queda con candado. Si el paquete no la
 *   define, está incluida (los paquetes anteriores no las traen).
 * - El negocio: lo que activó o apagó. Si no la ha tocado, sigue `defaultOn`.
 *   Las funciones que ya existían vienen activas, para no cambiarle nada a
 *   quien ya las usa.
 * - `available: false`: anunciada, aún no se puede activar.
 */

export const SECTORS = [
  'general', 'restaurant', 'fashion', 'hardware', 'retail', 'beauty', 'electronics',
  'automotive', 'health', 'sports', 'home', 'services', 'manufacturing',
] as const;
export type Sector = (typeof SECTORS)[number];

export const SECTOR_LABELS: Record<Sector, string> = {
  general: 'General',
  restaurant: 'Restaurante',
  fashion: 'Moda',
  hardware: 'Ferretería',
  retail: 'Comercio minorista',
  beauty: 'Belleza',
  electronics: 'Electrónica',
  automotive: 'Automotriz',
  health: 'Salud',
  sports: 'Deportes',
  home: 'Hogar',
  services: 'Servicios',
  manufacturing: 'Manufactura',
};

export type ModuleKey =
  | 'cash' | 'sellers' | 'commissions' | 'priceLists' | 'credit' | 'loyalty' | 'combos' | 'giftCards'
  | 'payables' | 'withholdings' | 'lots' | 'stockDocs' | 'delivery' | 'kitchen' | 'tables';

export type ModuleGroup = 'Ventas' | 'Clientes' | 'Inventario y compras' | 'Restaurante' | 'Entregas';

export interface ModuleDef {
  key: ModuleKey;
  name: string;
  description: string;
  group: ModuleGroup;
  /** Variable «feature» del paquete en Authoriza que la incluye en el plan. */
  plan: string;
  sectors: Sector[] | 'all';
  defaultOn: Sector[] | 'all';
  /** Necesita otra función activa (p. ej. comisiones → vendedores). */
  requires?: ModuleKey;
  available: boolean;
}

export const MODULES: ModuleDef[] = [
  {
    key: 'cash', group: 'Ventas', plan: 'fCaja',
    name: 'Caja y cierre',
    description: 'Apertura con base, medios de pago, arqueo y cierre Z de cada caja.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'sellers', group: 'Ventas', plan: 'fVendedores',
    name: 'Vendedor en la venta',
    description: 'Quién atendió cada venta y el informe de ventas por vendedor.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'commissions', group: 'Ventas', plan: 'fComisiones', requires: 'sellers',
    name: 'Comisiones y metas',
    description: 'Comisión de cada vendedor, metas del mes y su avance.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'priceLists', group: 'Ventas', plan: 'fListasPrecios',
    name: 'Listas de precios',
    description: 'Precios por tipo de cliente (mayorista, distribuidor…), precio por cantidad y descuento propio de cada cliente.',
    sectors: 'all',
    defaultOn: ['general', 'fashion', 'hardware', 'retail', 'electronics', 'automotive', 'health', 'sports', 'home', 'manufacturing'],
    available: true,
  },
  {
    key: 'credit', group: 'Ventas', plan: 'fCredito',
    name: 'Ventas a crédito y cartera',
    description: 'Cupo por cliente, abonos, recordatorios y cartera.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'combos', group: 'Ventas', plan: 'fCombosPromos',
    name: 'Combos y promociones',
    description: 'Combos, kits armados y promociones por tiempo.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'giftCards', group: 'Clientes', plan: 'fCombosPromos',
    name: 'Bonos de regalo',
    description: 'Bonos que tus clientes compran en la tienda y redimen en sus compras.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'loyalty', group: 'Clientes', plan: 'fPuntos',
    name: 'Puntos de fidelización',
    description: 'Tus clientes ganan puntos en cada compra y los redimen como descuento.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'payables', group: 'Inventario y compras', plan: 'fCuentasPorPagar',
    name: 'Cuentas por pagar',
    description: 'Facturas de compra a plazo, vencimientos y pagos a proveedores.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'withholdings', group: 'Inventario y compras', plan: 'fRetenciones',
    name: 'Retenciones y documento soporte',
    description: 'Retención en la fuente, ReteIVA y ReteICA en compras y ventas, certificados a proveedores y documento soporte para quien no factura.',
    sectors: 'all', defaultOn: [], available: true,
  },
  {
    key: 'lots', group: 'Inventario y compras', plan: 'fLotes',
    name: 'Lotes y vencimientos',
    description: 'N° de lote en la compra, venta por el que vence primero (FEFO), vencidos bloqueados y a quién se vendió cada lote.',
    sectors: 'all', defaultOn: ['health', 'restaurant'], available: true,
  },
  {
    key: 'stockDocs', group: 'Inventario y compras', plan: 'fDocInventario',
    name: 'Entradas y salidas con documento',
    description: 'Cada ajuste, baja o entrada sin compra lleva consecutivo, motivo, comprobante y se puede anular.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'delivery', group: 'Entregas', plan: 'fDomicilios',
    name: 'Domicilios con Shotra',
    description: 'Pide el domiciliario para tus pedidos sin salir de InOut.',
    sectors: 'all', defaultOn: 'all', available: true,
  },
  {
    key: 'kitchen', group: 'Restaurante', plan: 'fCocina',
    name: 'Pantalla de cocina',
    description: 'Los pedidos por preparar en pantalla completa (tablet o TV), con tiempos y alertas de atraso.',
    sectors: ['restaurant'], defaultOn: ['restaurant'], available: true,
  },
  {
    key: 'tables', group: 'Restaurante', plan: 'fMesas',
    name: 'Mesas y reservas',
    description: 'Plano del local, mesas en vivo y reservas desde la tienda online, con el pedido listo a la hora.',
    sectors: ['restaurant'], defaultOn: ['restaurant'], available: true,
  },
];

/** Funciones del plan (variables «feature» de Authoriza) con su nombre para el cliente. */
export const PLAN_FEATURES: Record<string, string> = {
  fCaja: 'Caja y cierre',
  fVendedores: 'Vendedor en la venta',
  fComisiones: 'Comisiones y metas',
  fListasPrecios: 'Listas de precios',
  fCredito: 'Ventas a crédito y cartera',
  fCombosPromos: 'Combos, promociones y bonos de regalo',
  fPuntos: 'Puntos de fidelización',
  fCuentasPorPagar: 'Cuentas por pagar',
  fRetenciones: 'Retenciones y documento soporte',
  fLotes: 'Lotes y vencimientos',
  fDocInventario: 'Entradas y salidas con documento',
  fDomicilios: 'Domicilios con Shotra',
  fCocina: 'Pantalla de cocina',
  fMesas: 'Mesas y reservas',
  fTiendaOnline: 'Tienda online',
};

export const MODULE_KEYS = MODULES.map((m) => m.key);

export function normalizeSector(raw: unknown): Sector {
  const s = String(raw ?? '').trim().toLowerCase();
  return (SECTORS as readonly string[]).includes(s) ? (s as Sector) : 'general';
}


/** Nombre de la pantalla de preparación según el negocio. */
export function kitchenLabel(_sector: Sector): string {
  return 'Cocina';
}

export interface ResolvedModule {
  key: ModuleKey;
  name: string;
  description: string;
  group: ModuleGroup;
  available: boolean;
  /** Viene activa por defecto para este tipo de negocio. */
  recommended: boolean;
  /** El plan del negocio la incluye. */
  inPlan: boolean;
  enabled: boolean;
  /** El negocio la cambió (si no, sigue el valor por defecto del sector). */
  custom: boolean;
  /** Por qué no se puede activar ahora (plan, otra función, cocina oculta). */
  blockedReason: string | null;
}

/** Lo que se sabe del negocio además de su sector. */
export interface BusinessContext {
  /** Cocina oculta: solo domicilios, sin atención en el local (carta de la tienda). */
  deliveryOnly?: boolean;
  /**
   * Variables «feature» del plan (Authoriza): { fLotes: 1, fMesas: 0 }. La que
   * no está, se considera incluida.
   */
  plan?: Record<string, number>;
}

/** Módulos que necesitan atender en el local. */
const NEEDS_VENUE: ModuleKey[] = ['tables'];

const inList = (list: Sector[] | 'all', sector: Sector) => list === 'all' || list.includes(sector);

export function inPlan(def: ModuleDef, ctx: BusinessContext): boolean {
  const v = ctx.plan?.[def.plan];
  return v === undefined || v === null || Number(v) >= 1;
}

/** Funciones que se le ofrecen a este tipo de negocio. */
export function offeredModules(sector: Sector): ModuleDef[] {
  return MODULES.filter((m) => inList(m.sectors, sector));
}

function blockedReason(def: ModuleDef, ctx: BusinessContext, enabledNow?: (k: ModuleKey) => boolean): string | null {
  if (!inPlan(def, ctx)) return `Tu plan no incluye ${def.name.toLowerCase()}. Para usarla, cambia de plan en Mi plan.`;
  if (ctx.deliveryOnly && NEEDS_VENUE.includes(def.key)) {
    return 'Tu negocio está configurado como cocina oculta (solo domicilios). Para usar mesas y reservas, desactívalo en la carta de la tienda.';
  }
  if (def.requires && enabledNow && !enabledNow(def.requires)) {
    const req = MODULES.find((m) => m.key === def.requires)!;
    return `Necesita ${req.name.toLowerCase()} activo.`;
  }
  return null;
}

export function resolveModules(sectorRaw: unknown, overrides?: Record<string, unknown> | null, ctx: BusinessContext = {}): {
  sector: Sector;
  sectorLabel: string;
  kitchenLabel: string;
  modules: ResolvedModule[];
} {
  const sector = normalizeSector(sectorRaw);
  const saved = overrides || {};
  const offered = offeredModules(sector);
  const state = new Map<ModuleKey, boolean>();
  const modules: ResolvedModule[] = [];
  // Primero las que no dependen de otra, para saber si su requisito está activo
  const ordered = [...offered.filter((m) => !m.requires), ...offered.filter((m) => m.requires)];
  for (const m of ordered) {
    const custom = typeof saved[m.key] === 'boolean';
    const wanted = custom ? (saved[m.key] as boolean) : inList(m.defaultOn, sector);
    const blocked = blockedReason(m, ctx, (k) => !!state.get(k));
    const enabled = m.available && !blocked && wanted;
    state.set(m.key, enabled);
    modules.push({
      key: m.key,
      name: m.name,
      description: m.description,
      group: m.group,
      available: m.available,
      recommended: inList(m.defaultOn, sector),
      inPlan: inPlan(m, ctx),
      enabled,
      custom: custom && m.available,
      blockedReason: blocked,
    });
  }
  const order = new Map(MODULES.map((m, i) => [m.key, i]));
  modules.sort((a, b) => order.get(a.key)! - order.get(b.key)!);
  return { sector, sectorLabel: SECTOR_LABELS[sector], kitchenLabel: kitchenLabel(sector), modules };
}

/** Valida un cambio: módulo ofrecido al sector, incluido en el plan y valor booleano. */
export function validateModuleChange(key: unknown, enabled: unknown, ctx: BusinessContext = {}, sectorRaw: unknown = 'general'): { key: ModuleKey; enabled: boolean } | string {
  const def = MODULES.find((m) => m.key === key);
  if (!def) return 'Función desconocida.';
  if (!inList(def.sectors, normalizeSector(sectorRaw))) return `${def.name} no aplica para tu tipo de negocio.`;
  if (!def.available) return `${def.name} estará disponible pronto.`;
  if (typeof enabled !== 'boolean') return 'Indica si la función queda activa o no.';
  if (enabled) {
    const blocked = blockedReason(def, ctx);
    if (blocked) return blocked;
  }
  return { key: def.key, enabled };
}
