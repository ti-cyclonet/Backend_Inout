import { BillingProfileService } from './billing-profile.service';

describe('BillingProfileService (InOut → Authoriza)', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.AUTHORIZA_API_URL = 'http://authoriza:3000/';
    process.env.INTERNAL_API_KEY = 'clave-interna-de-prueba-123';
    fetchMock = jest.fn();
    global.fetch = fetchMock as any;
  });
  afterAll(() => { global.fetch = realFetch; });

  const ok = (body: any, status = 200) => ({ ok: status < 400, status, json: async () => body });

  it('lee los datos del tenant de la sesión con la clave interna', async () => {
    fetchMock.mockResolvedValue(ok({ personType: 'J', configured: true }));
    const r = await new BillingProfileService().get('tenant 1');
    expect(r).toEqual({ personType: 'J', configured: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://authoriza:3000/api/billing-profile/tenants/tenant%201');
    expect(init.headers['x-internal-key']).toBe('clave-interna-de-prueba-123');
  });

  it('guarda con PUT y devuelve el error de validación de Authoriza tal cual', async () => {
    fetchMock.mockResolvedValue(ok({ message: 'Escribe la dirección.', errors: ['Escribe la dirección.'] }, 400));
    await expect(new BillingProfileService().save('t1', { personType: 'J' })).rejects.toMatchObject({ status: 400, response: { message: 'Escribe la dirección.' } });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PUT', body: JSON.stringify({ personType: 'J' }) });
  });

  it('un 401 de la clave interna no se convierte en "sesión vencida"', async () => {
    fetchMock.mockResolvedValue(ok({ message: 'No autorizado.' }, 401));
    await expect(new BillingProfileService().get('t1')).rejects.toMatchObject({ status: 502 });
  });

  it('si Authoriza no responde, avisa sin romper', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(new BillingProfileService().get('t1')).rejects.toMatchObject({ status: 502 });
  });
});
