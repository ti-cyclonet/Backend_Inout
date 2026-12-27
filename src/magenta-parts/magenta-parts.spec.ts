import { onpremLicense } from '../onprem-license/onprem-license';
import { MagentaPartsService } from './magenta-parts.service';
import { InternalKeyGuard } from '../common/internal-key.guard';
import { cityKey, resolveMagentaSales, searchWords, sellsToTechnicians, validateMagentaSales, validateMarks } from './magenta-sales';

const business = { name: 'Refrigeración Caribe', nit: '900.1-1', phone: '3001234567' };

describe('vender a técnicos de Magenta', () => {
  it.each([['Bogotá D.C.', 'bogota'], ['Bogotá, Colombia', 'bogota'], ['  BOGOTA ', 'bogota'], ['Cartagena de Indias', 'cartagena'], ['Santa Marta (Magdalena)', 'santa marta'], ['Turbaco', 'cartagena'], ['Turbaco, Bolívar', 'cartagena'], ['Itagüí', 'medellin'], ['Santiago de Cali', 'cali'], ['Pasto', 'pasto'], [null, '']])(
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

describe('a quién se le ofrece y qué artículos', () => {
  it.each([['general', true], ['hardware', true], ['Retail', true], [undefined, true], ['fashion', false], ['restaurant', false], ['beauty', false], ['health', false], ['sports', false]])(
    'sector %s: %s', (sector, yes) => expect(sellsToTechnicians(sector)).toBe(yes));

  const itemId = 'a1000000-0000-4000-8000-000000000001';
  it('marcas válidas; sin lista no cambia ninguna', () => {
    expect(validateMarks(undefined)).toEqual([]);
    expect(validateMarks([{ itemType: 'product', itemId, marked: true, otro: 1 }])).toEqual([{ itemType: 'product', itemId, marked: true }]);
  });
  it.each([['tipo', { itemType: 'kit', itemId, marked: true }], ['id', { itemType: 'product', itemId: "x' or 1=1", marked: true }], ['valor', { itemType: 'product', itemId, marked: 'si' }]])(
    'rechaza %s inválido', (_n, m) => expect(() => validateMarks([m])).toThrow('artículos'));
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

describe('instalación en servidor propio', () => {
  afterEach(() => jest.restoreAllMocks());

  const service = () => new MagentaPartsService(
    {} as any, {} as any, {} as any, { fetchLimits: async () => ({ businessSector: 'hardware' }) } as any, {} as any, {} as any,
  );

  it('no ofrece vender a técnicos, aunque el tipo de negocio aplique', async () => {
    jest.spyOn(onpremLicense, 'isOnprem').mockReturnValue(true);
    expect(await service().getSettings('t1')).toEqual({ offered: false, enabled: false, city: '', articles: 0 });
    expect(await service().items('t1')).toEqual([]);
    await expect(service().updateSettings('t1', { enabled: true })).rejects.toThrow('no aplica');
  });
});
