import { BadRequestException } from '@nestjs/common';
import { customText, resolveOrderCustom, validateLineCustom, validateOrderCustomSettings } from './order-custom';

describe('Condiciones de compra por prenda', () => {
  const on = resolveOrderCustom({ enabled: true });
  const P = 'Vestido Gracia';

  it('apagadas por defecto, con listas sugeridas', () => {
    const d = resolveOrderCustom(null);
    expect(d.enabled).toBe(false);
    expect(d.sizes).toContain('M');
    expect(d.measurements).toEqual(['Busto', 'Cintura', 'Cadera', 'Largo']);
  });

  it('si la tienda no las pide, la línea no guarda nada', () => {
    expect(validateLineCustom(resolveOrderCustom(null), { size: 'M' }, P)).toBeNull();
  });

  it('normaliza talla, medidas (en el orden de la tienda), tela, color e indicaciones', () => {
    const r = validateLineCustom(on, {
      size: 'm',
      measurements: [{ label: 'cintura', cm: '74' }, { label: 'Busto', cm: 92.25 }, { label: 'Hombro', cm: 40 }, { label: 'Largo', cm: '' }],
      fabric: 'lino',
      color: '  Verde   esmeralda ',
      notes: '  Manga\r\n3/4  ',
    }, P);
    expect(r).toEqual({
      size: 'M',
      measurements: [{ label: 'Busto', cm: 92.3 }, { label: 'Cintura', cm: 74 }],
      fabric: 'Lino',
      color: 'Verde esmeralda',
      notes: 'Manga\n3/4',
    });
  });

  it('la talla es obligatoria si la tienda así lo pide', () => {
    expect(() => validateLineCustom(on, {}, P)).toThrow(`Elige la talla de ${P}.`);
    const opcional = resolveOrderCustom({ enabled: true, sizeRequired: false });
    expect(validateLineCustom(opcional, {}, P)).toBeNull();
  });

  it('rechaza tallas que no existen y medidas fuera de rango', () => {
    expect(() => validateLineCustom(on, { size: 'XXXL' }, P)).toThrow(BadRequestException);
    expect(() => validateLineCustom(on, { size: 'M', measurements: [{ label: 'Busto', cm: 500 }] }, P)).toThrow(/entre 10 y 250 cm/);
  });

  it('tela o color "otro" solo si la tienda lo permite', () => {
    const cerrada = resolveOrderCustom({ enabled: true, allowOther: false });
    expect(() => validateLineCustom(cerrada, { size: 'M', fabric: 'Denim' }, P)).toThrow(/no está disponible/);
    expect(validateLineCustom(on, { size: 'M', fabric: 'Denim' }, P)).toEqual({ size: 'M', fabric: 'Denim' });
  });

  it('sin indicaciones si la tienda no las permite', () => {
    const sinNotas = resolveOrderCustom({ enabled: true, allowNotes: false });
    expect(validateLineCustom(sinNotas, { size: 'S', notes: 'hola' }, P)).toEqual({ size: 'S' });
  });

  it('customText: lo que se muestra en el pedido, la venta y el comprobante', () => {
    expect(customText({ size: 'M', measurements: [{ label: 'Busto', cm: 92.5 }], fabric: 'Lino', color: 'Beige', notes: 'Sin bolsillos' })).toEqual([
      'Talla: M', 'Medidas: Busto 92,5 cm', 'Tela: Lino', 'Color: Beige', 'Indicaciones: Sin bolsillos',
    ]);
    expect(customText(null)).toEqual([]);
  });

  it('configuración del panel: limpia listas y exige al menos una condición', () => {
    const s = validateOrderCustomSettings({ enabled: true, sizes: [' s ', 'S', 'M', ''], measurements: [], fabrics: [], colors: [], allowNotes: false, allowOther: true });
    expect(s.sizes).toEqual(['s', 'M']);
    expect(() => validateOrderCustomSettings({ enabled: true, sizes: [], measurements: [], fabrics: [], colors: [], allowNotes: false, allowOther: false }))
      .toThrow(/al menos una condición/);
    expect(validateOrderCustomSettings({ enabled: 'si' }).enabled).toBe(false);
  });
});
