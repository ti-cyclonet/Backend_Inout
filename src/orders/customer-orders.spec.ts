import { customerOrderLines, customerOrderSummary, itemsText } from './customer-orders';
import { OrdersService } from './orders.service';
import { OrderAutomationService } from './order-automation.service';

const token = 'a'.repeat(48);
const pedido = (extra: any = {}): any => ({
  tenantId: 't1', trackingToken: token, orderCode: 'PED-001', status: 'CONFIRMED', createdAt: new Date(),
  customerName: 'Ana <b>Ruiz</b> | 300', customerEmail: 'ana@correo.test', customerPhone: '300', customerAddress: 'Calle 1',
  total: '65000.00', amountPaid: '0', depositRequired: '0', deliveryFee: '5000',
  items: [
    { productName: 'Jugo', quantity: 2, subtotal: 10000 },
    { productName: 'Carne', quantity: 1, subtotal: 30000, combo: { groupId: 'g', comboName: 'Combo familiar', comboQuantity: 1 } },
    { productName: 'Papas', quantity: 1, subtotal: 20000, combo: { groupId: 'g', comboName: 'Combo familiar', comboQuantity: 1 } },
  ],
  ...extra,
});

describe('Mis pedidos', () => {
  it('agrupa los combos y resume las líneas', () => {
    const lines = customerOrderLines(pedido().items);
    expect(lines).toEqual([{ name: 'Jugo', quantity: 2, subtotal: 10000 }, { name: 'Combo familiar', quantity: 1, subtotal: 50000 }]);
    expect(itemsText(lines)).toBe('Jugo y 1 más');
    expect(customerOrderLines(null)).toEqual([]);
  });

  it('no expone datos de contacto y un cancelado no debe nada', () => {
    const s = customerOrderSummary(pedido({ status: 'CANCELLED' }));
    expect(s).toEqual(expect.objectContaining({ token, total: 65000, balanceDue: 0 }));
    expect(JSON.stringify(s)).not.toMatch(/Ana|Calle|correo/);
  });

  it('busca los de la cuenta y los de invitado con su mismo correo, siempre en esa tienda', async () => {
    const find = jest.fn(async () => [pedido()]);
    const list = (email: string | null) => OrdersService.prototype.findCustomerOrders.call({ orderRepository: { find } } as any, 't1', 'u1', email);
    expect((await list(' Ana@Correo.test '))[0].token).toBe(token);
    const where = (find.mock.calls as any)[0][0].where;
    expect(where).toHaveLength(2);
    expect(where.every((w: any) => w.tenantId === 't1')).toBe(true);
    expect(where[0].customerId).toBe('u1');
    expect(where[1].customerEmail.objectLiteralParameters).toEqual({ accountEmail: 'ana@correo.test' });
    await list(null);
    expect((find.mock.calls as any)[1][0].where).toHaveLength(1);
  });
});

describe('Correo de pedido recibido', () => {
  const limits = { tryConsume: jest.fn(async () => true), decrement: jest.fn(async () => undefined) };
  const config = { getConfig: jest.fn(async () => ({ slug: 'mi-tienda' })) };
  const service = new OrderAutomationService({} as any, {} as any, {} as any, config as any, limits as any);
  let fetchMock: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    fetchMock = jest.spyOn(global, 'fetch' as any).mockImplementation(async () => ({ ok: true, json: async () => ({ success: true }) }));
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => fetchMock.mockRestore());
  const enviado = () => JSON.parse(fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/notifications/send'))![1].body);

  it('lleva el enlace de seguimiento, los productos y los datos escapados', async () => {
    expect(await service.sendOrderReceived(pedido({ depositRequired: 30000 }))).toBe(true);
    const { to, templateCode, variables } = enviado();
    expect([to, templateCode]).toEqual(['ana@correo.test', 'MARKETPLACE_ORDER_RECEIVED']);
    expect(variables.trackingUrl).toMatch(new RegExp(`/marketplace/mi-tienda/pedido/${token}$`));
    expect(variables.itemsTable).toContain('Combo familiar');
    expect(variables.itemsTable).toContain('Domicilio');
    expect(variables.customerName).toBe('Ana &lt;b&gt;Ruiz&lt;/b&gt;');
    expect(variables.paymentText).toContain('30.000');
  });

  it('sin correo válido no envía ni gasta cupo', async () => {
    for (const customerEmail of [null, '', 'ana', 'a@b.co, c@d.co']) expect(await service.sendOrderReceived(pedido({ customerEmail }))).toBe(false);
    expect(limits.tryConsume).not.toHaveBeenCalled();
  });

  it('si algo falla no lanza y devuelve el cupo', async () => {
    fetchMock.mockImplementation(async () => { throw new Error('sin red'); });
    expect(await service.sendOrderReceived(pedido())).toBe(false);
    expect(limits.decrement).toHaveBeenCalledWith('t1', 'nCorreos');
    limits.tryConsume.mockRejectedValueOnce(new Error('bd'));
    expect(await service.sendOrderReceived(pedido())).toBe(false);
  });
});
