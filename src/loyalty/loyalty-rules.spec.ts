import {
  DEFAULT_LOYALTY, cashbackPercent, expiresAt, isExpired, loyaltyRules, loyaltySettingsError, maxRedeemable, pointsEarned, pointsValue, redemptionError, reverseEarnPoints,
} from './loyalty-rules';

const on = loyaltyRules({ ...DEFAULT_LOYALTY, enabled: true }); // 1 punto por cada $1.000; 1 punto = $10; mínimo 100

describe('puntos de fidelización', () => {
  it('normaliza lo guardado (decimales como texto) y usa los valores por defecto', () => {
    expect(loyaltyRules(null)).toEqual(DEFAULT_LOYALTY);
    expect(loyaltyRules({ enabled: true, pesosPerPoint: '2000.00', pointValue: '5.00', pointsPerPurchase: 3, minRedeem: 50, expiryMonths: 6 }))
      .toEqual({ enabled: true, pesosPerPoint: 2000, pointValue: 5, pointsPerPurchase: 3, minRedeem: 50, expiryMonths: 6 });
    expect(cashbackPercent(on)).toBe(1);
  });

  it('gana puntos por lo pagado en dinero, más los de la compra', () => {
    expect(pointsEarned(89000, on)).toBe(89);
    expect(pointsEarned(999, on)).toBe(0);
    expect(pointsEarned(50000, { ...on, pointsPerPurchase: 5 })).toBe(55);
    expect(pointsEarned(0, { ...on, pointsPerPurchase: 5 })).toBe(0);
    expect(pointsEarned(89000, { ...on, enabled: false })).toBe(0);
  });

  it('valor y máximo redimible', () => {
    expect(pointsValue(250, on)).toBe(2500);
    expect(maxRedeemable(500, 3000, on)).toBe(300);
    expect(maxRedeemable(250, 100000, on)).toBe(250);
    expect(maxRedeemable(99, 100000, on)).toBe(0);
    expect(maxRedeemable(500, 100000, { ...on, enabled: false })).toBe(0);
  });

  it('valida la redención', () => {
    expect(redemptionError(150, 200, 89000, on)).toBeNull();
    expect(redemptionError(150, 200, 89000, { ...on, enabled: false })).toMatch(/no está activo/);
    expect(redemptionError(1.5, 200, 89000, on)).toMatch(/entero/);
    expect(redemptionError(300, 200, 89000, on)).toMatch(/tiene 200 puntos/);
    expect(redemptionError(50, 200, 89000, on)).toMatch(/desde 100/);
    expect(redemptionError(200, 200, 1500, on)).toMatch(/superas el total/);
  });

  it('vencimiento: el saldo vence si el cliente no compra en el plazo', () => {
    const last = new Date('2026-01-10T15:00:00Z');
    expect(expiresAt(last, on)!.toISOString().slice(0, 10)).toBe('2027-01-10');
    expect(isExpired(last, on, new Date('2027-01-09T00:00:00Z'))).toBe(false);
    expect(isExpired(last, on, new Date('2027-01-11T00:00:00Z'))).toBe(true);
    expect(isExpired(last, { ...on, expiryMonths: 0 }, new Date('2030-01-01'))).toBe(false);
    expect(expiresAt(null, on)).toBeNull();
  });

  it('al anular no deja el saldo en negativo', () => {
    expect(reverseEarnPoints(89, 300)).toBe(89);
    expect(reverseEarnPoints(89, 40)).toBe(40);
    expect(reverseEarnPoints(89, 0)).toBe(0);
  });

  it('valida la configuración', () => {
    expect(loyaltySettingsError({ pesosPerPoint: 1000, pointValue: 10, minRedeem: 100, expiryMonths: 12 })).toBeNull();
    expect(loyaltySettingsError({ pesosPerPoint: 0 })).toMatch(/pesos por punto/);
    expect(loyaltySettingsError({ pointValue: 0 })).toMatch(/valor del punto/);
    expect(loyaltySettingsError({ minRedeem: 0 })).toMatch(/mínimo/);
    expect(loyaltySettingsError({ expiryMonths: 200 })).toMatch(/vencimiento/);
    expect(loyaltySettingsError({ pointsPerPurchase: 2.5 })).toMatch(/entero/);
    expect(loyaltySettingsError({ pesosPerPoint: 10, pointValue: 10 })).toMatch(/más del 50 %/);
  });
});
