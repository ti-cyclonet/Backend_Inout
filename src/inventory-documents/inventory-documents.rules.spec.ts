import { DEFAULT_REASONS, linesError, movementNote, reasonNameError } from './inventory-documents.rules';

const id = '11111111-2222-3333-4444-555555555555';
const lot = '66666666-7777-8888-9999-000000000000';

describe('Documentos de inventario', () => {
  it('trae los motivos de arranque con una baja por vencimiento', () => {
    expect(DEFAULT_REASONS.filter((r) => r.kind === 'EXPIRY')).toEqual([{ type: 'OUT', name: 'Vencimiento', kind: 'EXPIRY' }]);
    expect(DEFAULT_REASONS.some((r) => r.type === 'IN')).toBe(true);
  });

  it('valida las líneas', () => {
    expect(linesError('OUT', [])).toMatch(/al menos un ítem/);
    expect(linesError('OUT', [{ itemType: 'material', itemId: 'x', quantity: 1 }])).toMatch(/no es válido/);
    expect(linesError('OUT', [{ itemType: 'material', itemId: id, quantity: 0 }])).toMatch(/mayor que cero/);
    expect(linesError('OUT', [{ itemType: 'material', itemId: id, quantity: 1.234 }])).toMatch(/dos decimales/);
    expect(linesError('IN', [{ itemType: 'material', itemId: id, quantity: 1, unitCost: -5 }])).toMatch(/costo/);
    expect(linesError('IN', [{ itemType: 'material', itemId: id, quantity: 1, lotId: lot }])).toMatch(/lote no aplica/);
    expect(linesError('OUT', [{ itemType: 'product', itemId: id, quantity: 1, lotId: lot }])).toMatch(/lote no aplica/);
    expect(linesError('OUT', [{ itemType: 'material', itemId: id, quantity: 1 }, { itemType: 'material', itemId: id, quantity: 2 }])).toMatch(/repetido/);
    // El mismo material de dos lotes distintos sí se puede
    expect(linesError('OUT', [{ itemType: 'material', itemId: id, quantity: 1, lotId: lot }, { itemType: 'material', itemId: id, quantity: 2 }])).toBeNull();
    expect(linesError('IN', [{ itemType: 'product', itemId: id, quantity: 2.5, unitCost: 1200 }])).toBeNull();
  });

  it('valida el nombre del motivo y arma la nota del Kardex', () => {
    expect(reasonNameError('ab')).toMatch(/3 caracteres/);
    expect(reasonNameError('x'.repeat(61))).toMatch(/60/);
    expect(reasonNameError('Robo')).toBeNull();
    expect(movementNote('SAL-00003', 'Vencimiento', ' · Lote L-1', '  revisado  ')).toBe('SAL-00003 · Vencimiento · Lote L-1 · revisado');
    expect(movementNote('ENT-00001', 'Sobrante', '', '').length).toBeLessThanOrEqual(255);
  });
});
