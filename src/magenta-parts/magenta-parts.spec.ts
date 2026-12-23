import { InternalKeyGuard } from '../common/internal-key.guard';
import { cityKey, resolveMagentaSales, searchWords, validateMagentaSales } from './magenta-sales';

const business = { name: 'Refrigeración Caribe', nit: '900.1-1', phone: '3001234567' };

describe('vender a técnicos de Magenta', () => {
  it.each([['Bogotá D.C.', 'bogota'], ['Bogotá, Colombia', 'bogota'], ['  BOGOTA ', 'bogota'], ['Cartagena de Indias', 'cartagena'], ['Santa Marta (Magdalena)', 'santa marta'], [null, '']])(
    'la ciudad %s se compara como %s', (raw, key) => expect(cityKey(raw)).toBe(key));

  it('la búsqueda no distingue tildes ni repite palabras', () => expect(searchWords(' Válvula  VALVULA 35 ')).toEqual(['valvula', '35']));

  it('apagado por defecto y sin ciudad', () => {
    expect(resolveMagentaSales(null)).toEqual({ enabled: false, city: '' });
    expect(resolveMagentaSales({ enabled: true })).toEqual({ enabled: false, city: '' });
  });

  it('para activarlo pide ciudad, nombre, NIT y teléfono', () => {
    expect(() => validateMagentaSales({ enabled: true, city: ' ' }, business)).toThrow('ciudad');
    expect(() => validateMagentaSales({ enabled: true, city: 'Cali' }, { ...business, nit: '' })).toThrow('el NIT');
    expect(validateMagentaSales({ enabled: true, city: ' Cali ' }, business)).toEqual({ enabled: true, city: 'Cali' });
  });

  it('apagarlo no pide nada y conserva la ciudad', () =>
    expect(validateMagentaSales({ enabled: false, city: 'Cali' }, { name: '', nit: '', phone: '' })).toEqual({ enabled: false, city: 'Cali' }));
});

describe('clave interna', () => {
  const old = process.env.INTERNAL_API_KEY;
  afterEach(() => { process.env.INTERNAL_API_KEY = old; });
  const enter = (key?: string) => new InternalKeyGuard().canActivate({ switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-internal-key': key } }) }) } as any);

  it('solo entra con la clave correcta', () => {
    process.env.INTERNAL_API_KEY = 'abc';
    expect(enter('abc')).toBe(true);
    expect(() => enter('abd')).toThrow();
    expect(() => enter()).toThrow();
  });
  it('sin clave configurada no entra nadie', () => {
    process.env.INTERNAL_API_KEY = '';
    expect(() => enter('')).toThrow();
  });
});
