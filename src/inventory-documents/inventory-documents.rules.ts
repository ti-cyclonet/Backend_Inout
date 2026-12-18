/**
 * Documentos de entrada y salida de inventario: reglas puras
 * (inventory-documents.rules.spec.ts). El servicio las aplica en una transacción.
 */

export type DocType = 'IN' | 'OUT';
export type ItemType = 'material' | 'composite' | 'product';
/** EXPIRY: baja por vencimiento (sale de un lote vencido). */
export type ReasonKind = 'GENERAL' | 'EXPIRY';

export const DOC_PREFIX: Record<DocType, string> = { IN: 'ENT', OUT: 'SAL' };
export const DOC_LABEL: Record<DocType, string> = { IN: 'Entrada de inventario', OUT: 'Salida de inventario' };

/** Motivos con los que arranca cada negocio (los puede renombrar, apagar y crear otros). */
export const DEFAULT_REASONS: { type: DocType; name: string; kind: ReasonKind }[] = [
  { type: 'OUT', name: 'Vencimiento', kind: 'EXPIRY' },
  { type: 'OUT', name: 'Daño o merma', kind: 'GENERAL' },
  { type: 'OUT', name: 'Consumo interno', kind: 'GENERAL' },
  { type: 'OUT', name: 'Obsequio o muestra', kind: 'GENERAL' },
  { type: 'OUT', name: 'Traslado a otra sede', kind: 'GENERAL' },
  { type: 'OUT', name: 'Devolución a proveedor', kind: 'GENERAL' },
  { type: 'OUT', name: 'Faltante de inventario', kind: 'GENERAL' },
  { type: 'IN', name: 'Sobrante de inventario', kind: 'GENERAL' },
  { type: 'IN', name: 'Devolución de cliente', kind: 'GENERAL' },
  { type: 'IN', name: 'Bonificación de proveedor', kind: 'GENERAL' },
  { type: 'IN', name: 'Traslado desde otra sede', kind: 'GENERAL' },
];

export interface LineInput {
  itemType: ItemType;
  itemId: string;
  quantity: number;
  /** Solo entradas: costo unitario (si no viene, el costo promedio actual). */
  unitCost?: number | null;
  /** Solo salidas de materiales: lote del que sale. */
  lotId?: string | null;
}

export const MAX_LINES = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Error de las líneas de un documento, o null si están bien. */
export function linesError(type: DocType, lines: LineInput[] | null | undefined): string | null {
  if (!Array.isArray(lines) || !lines.length) return 'Agrega al menos un ítem.';
  if (lines.length > MAX_LINES) return `Un documento admite hasta ${MAX_LINES} ítems.`;
  const seen = new Set<string>();
  for (const [i, l] of lines.entries()) {
    const n = i + 1;
    if (!l || !['material', 'composite', 'product'].includes(l.itemType) || !UUID.test(String(l.itemId || ''))) return `Ítem ${n}: no es válido.`;
    const q = Number(l.quantity);
    if (!Number.isFinite(q) || q <= 0) return `Ítem ${n}: la cantidad debe ser mayor que cero.`;
    if (r2(q) !== q) return `Ítem ${n}: la cantidad admite hasta dos decimales.`;
    if (type === 'IN' && l.unitCost !== undefined && l.unitCost !== null && (!Number.isFinite(Number(l.unitCost)) || Number(l.unitCost) < 0)) return `Ítem ${n}: el costo no es válido.`;
    if (l.lotId && (type !== 'OUT' || l.itemType !== 'material' || !UUID.test(String(l.lotId)))) return `Ítem ${n}: el lote no aplica.`;
    const key = `${l.itemType}:${l.itemId}:${l.lotId || ''}`;
    if (seen.has(key)) return `Ítem ${n}: está repetido; suma las cantidades en una sola línea.`;
    seen.add(key);
  }
  return null;
}

/** Nombre del motivo, limpio. */
export function reasonNameError(name: unknown): string | null {
  const n = String(name ?? '').trim();
  if (n.length < 3) return 'El motivo debe tener al menos 3 caracteres.';
  if (n.length > 60) return 'El motivo admite hasta 60 caracteres.';
  return null;
}

/** Texto del movimiento en el Kardex (máx. 255). */
export function movementNote(code: string, reason: string, extra?: string | null, notes?: string | null): string {
  return [`${code} · ${reason}${extra || ''}`, (notes || '').trim()].filter(Boolean).join(' · ').slice(0, 255);
}
