import { teamFromDependents } from './team';

describe('equipo del negocio (vendedores)', () => {
  const dep = (userId: string, roles: string[], o: any = {}) => ({ userId, firstName: 'Ana', firstSurname: 'Ruiz', email: 'a@t.co', documentNumber: '123', phone: '300', isActive: true, roles: roles.map((name) => ({ name })), ...o });

  it('deja el personal con su rol y quita a los clientes', () => {
    const t = teamFromDependents([
      dep('u1', ['operatorInout'], { firstName: 'Laura', firstSurname: 'Gómez' }),
      dep('c1', ['clienteInout'], { firstName: 'Valentina' }),
      dep('u2', ['adminInout'], { firstName: 'Mateo', firstSurname: 'Díaz' }),
    ]);
    expect(t).toEqual([
      { id: 'u1', name: 'Laura Gómez', role: 'Operador' },
      { id: 'u2', name: 'Mateo Díaz', role: 'Administrador' },
    ]);
  });

  it('no expone documento, teléfono ni correo cuando hay nombre', () => {
    const [m] = teamFromDependents([dep('u1', ['operatorInout'])]);
    expect(Object.keys(m).sort()).toEqual(['id', 'name', 'role']);
  });

  it('omite inactivos y repetidos; usa razón social o correo si no hay nombre', () => {
    const t = teamFromDependents([
      dep('u1', ['operatorInout'], { isActive: false }),
      dep('u2', ['viewerInout'], { firstName: null, firstSurname: null, businessName: 'Tienda Sur SAS' }),
      dep('u3', ['operatorInout'], { firstName: null, firstSurname: null, email: 'caja@t.co' }),
      dep('u3', ['operatorInout'], { firstName: null, firstSurname: null, email: 'caja@t.co' }),
      { roles: [{ name: 'operatorInout' }] },
    ]);
    expect(t.map((x) => x.name)).toEqual(['caja@t.co', 'Tienda Sur SAS']);
    expect(t.find((x) => x.id === 'u2')!.role).toBe('Consulta');
  });

  it('un cliente que también trabaja en el negocio sale como personal', () => {
    expect(teamFromDependents([dep('u1', ['clienteInout', 'operatorInout'])])[0].role).toBe('Operador');
  });

  it('sin datos: lista vacía', () => {
    expect(teamFromDependents(null)).toEqual([]);
  });
});
