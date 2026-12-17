import { LotState, lotLabel, normalizeLots, planFefo } from './fefo';

const lot = (id: string, date: string, expiration: string | null, quantity: number, remaining: number | null, code: string | null = null): LotState =>
  ({ id, date, expiration, quantity, remaining, code });
const TODAY = '2026-12-17';

describe('normalizeLots', () => {
  it('reparte el stock entre lotes sin saldo, de la compra más reciente a la más vieja', () => {
    const { lots, changed } = normalizeLots([
      lot('a', '2026-10-01', '2027-03-01', 100, null),
      lot('b', '2026-11-01', '2027-06-01', 100, null),
      lot('c', '2026-12-01', '2027-09-01', 50, null),
    ], 120);
    expect(lots.map((l) => l.remaining)).toEqual([0, 70, 50]);
    expect(changed.sort()).toEqual(['a', 'b', 'c']);
  });

  it('si los lotes suman más que el stock, descuenta el sobrante por FEFO', () => {
    const { lots, changed } = normalizeLots([
      lot('a', '2026-10-01', '2027-08-01', 100, 100),
      lot('b', '2026-11-01', '2027-02-01', 30, 30),
    ], 110);
    expect(lots.map((l) => l.remaining)).toEqual([100, 10]); // sobran 20: salen del que vence primero (b)
    expect(changed).toEqual(['b']);
  });

  it('no cambia nada si cuadra (el resto es stock sin lote)', () => {
    const { lots, changed } = normalizeLots([lot('a', '2026-10-01', null, 10, 8)], 20);
    expect(lots[0].remaining).toBe(8);
    expect(changed).toEqual([]);
  });
});

describe('planFefo', () => {
  const norm = (ls: LotState[], onHand: number) => normalizeLots(ls, onHand).lots;

  it('vende primero el lote que vence primero', () => {
    const ls = norm([lot('a', '2026-10-01', '2027-08-31', 200, 200, 'L-A'), lot('b', '2026-11-01', '2027-03-31', 50, 5, 'L-B')], 205);
    const { picks, expired } = planFefo(ls, 205, 8, TODAY);
    expect(expired).toBeNull();
    expect(picks).toEqual([
      { lotId: 'b', code: 'L-B', expiration: '2027-03-31', quantity: 5 },
      { lotId: 'a', code: 'L-A', expiration: '2027-08-31', quantity: 3 },
    ]);
  });

  it('un lote elegido a mano va primero', () => {
    const ls = norm([lot('a', '2026-10-01', '2027-08-31', 200, 200), lot('b', '2026-11-01', '2027-03-31', 50, 50)], 250);
    expect(planFefo(ls, 250, 2, TODAY, 'a').picks).toEqual([{ lotId: 'a', code: null, expiration: '2027-08-31', quantity: 2 }]);
  });

  it('usa el stock sin lote antes que un lote vencido', () => {
    const ls = norm([lot('v', '2026-01-01', '2026-11-30', 10, 4)], 10);
    const { picks, expired } = planFefo(ls, 10, 6, TODAY);
    expect(picks).toEqual([{ lotId: null, code: null, expiration: null, quantity: 6 }]);
    expect(expired).toBeNull();
  });

  it('marca el vencido si no queda otra cosa (la venta se bloquea)', () => {
    const ls = norm([lot('v', '2026-01-01', '2026-11-30', 10, 4, 'L-V')], 4);
    const { expired } = planFefo(ls, 4, 1, TODAY);
    expect(expired?.id).toBe('v');
  });

  it('elegir a mano un lote vencido también se marca', () => {
    const ls = norm([lot('v', '2026-01-01', '2026-11-30', 10, 4), lot('a', '2026-10-01', '2027-08-31', 10, 10)], 14);
    expect(planFefo(ls, 14, 1, TODAY, 'v').expired?.id).toBe('v');
  });

  it('el lote que vence hoy todavía se puede vender', () => {
    const ls = norm([lot('h', '2026-01-01', TODAY, 3, 3)], 3);
    expect(planFefo(ls, 3, 1, TODAY).expired).toBeNull();
  });
});

describe('lotLabel', () => {
  it('usa el número, o el vencimiento si no tiene', () => {
    expect(lotLabel({ code: 'L-123', expiration: null })).toBe('L-123');
    expect(lotLabel({ code: null, expiration: '2027-08-31' })).toBe('vence 31/08/2027');
    expect(lotLabel({ code: null, expiration: null })).toBe('sin N°');
  });
});
