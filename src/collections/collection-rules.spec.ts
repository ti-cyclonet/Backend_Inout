import {
  cleanCollection, cleanProductIds, collectionStatus, isNewCollection, notOrderableMessage,
} from './collection-rules';

const NOW = new Date('2026-11-30T15:00:00Z');
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

describe('colecciones por temporada', () => {
  it('estado según las fechas', () => {
    expect(collectionStatus({ startsAt: null, endsAt: null }, NOW)).toBe('ACTIVE');
    expect(collectionStatus({ startsAt: days(3), endsAt: null }, NOW)).toBe('UPCOMING');
    expect(collectionStatus({ startsAt: days(-10), endsAt: days(20) }, NOW)).toBe('ACTIVE');
    expect(collectionStatus({ startsAt: days(-90), endsAt: days(-1) }, NOW)).toBe('ENDED');
    // El cierre es exclusivo: en el instante de cierre ya terminó
    expect(collectionStatus({ startsAt: null, endsAt: NOW }, NOW)).toBe('ENDED');
  });

  it('"Nueva" solo los primeros 30 días de una colección vigente', () => {
    expect(isNewCollection({ startsAt: days(-5), endsAt: null }, NOW)).toBe(true);
    expect(isNewCollection({ startsAt: days(-45), endsAt: null }, NOW)).toBe(false);
    expect(isNewCollection({ startsAt: days(5), endsAt: null }, NOW)).toBe(false);
    expect(isNewCollection({ startsAt: null, endsAt: null, createdAt: days(-2) }, NOW)).toBe(true);
  });

  it('valida y limpia el formulario', () => {
    const c = cleanCollection({ name: '  Otoño   2026 ', description: ' Tonos tierra ', startsAt: '2026-12-01', endsAt: '2027-03-01' });
    expect(c.name).toBe('Otoño 2026');
    expect(c.description).toBe('Tonos tierra');
    expect(c.showBanner).toBe(true);
    expect(c.startsAt?.toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(() => cleanCollection({ name: 'X' })).toThrow('nombre');
    expect(() => cleanCollection({ name: 'Otoño', startsAt: '2026-12-10', endsAt: '2026-12-01' })).toThrow('posterior');
    expect(() => cleanCollection({ name: 'Otoño', startsAt: 'mañana' })).toThrow('no es válida');
    expect(cleanCollection({ name: 'Otoño', showBanner: false }).showBanner).toBe(false);
  });

  it('ids de producto sin repetir ni basura', () => {
    expect(cleanProductIds(['a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'x', 5])).toEqual([
      'a0000000-0000-0000-0000-000000000001',
    ]);
    expect(() => cleanProductIds('nope')).toThrow();
  });

  it('mensaje al pedir fuera de temporada', () => {
    expect(notOrderableMessage('Vestido', { name: 'Otoño', startsAt: days(-1), endsAt: null }, NOW)).toBeNull();
    expect(notOrderableMessage('Vestido', { name: 'Otoño', startsAt: new Date('2026-12-15T15:00:00Z'), endsAt: null }, NOW)).toContain(
      'que llega el 15 de diciembre de 2026',
    );
    expect(notOrderableMessage('Vestido', { name: 'Verano', startsAt: null, endsAt: days(-1) }, NOW)).toContain('ya terminó');
  });
});
