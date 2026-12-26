import { describe, expect, it, vi } from 'vitest';
import { OpticalConnectionsService } from './optical-connections.service.js';
function setup() {
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    box: { findUnique: vi.fn().mockResolvedValue({ id: 'nap', type: 'NAP' }) },
    fiber: { findUnique: vi.fn().mockResolvedValue({ id: 'f10', number: 10, cable: { cableId: 'c4', cable: { code: 'FIBRA-4' } } }) },
    cableConnection: { findFirst: vi.fn().mockResolvedValue({ id: 'assignment', fiberFrom: 1, fiberTo: 12 }) },
    splitterPort: { findUnique: vi.fn().mockResolvedValue({ id: 'port', portType: 'OUTPUT', number: 1, splitter: { boxId: 'nap', code: 'SPL' } }), update: vi.fn().mockResolvedValue({}) },
    opticalConnection: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({ id: 'link' }) },
    opticalTermination: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockImplementation(async ({ data }) => ({ id: data.entityId })) },
  };
  const client = Object.assign(prisma, { $transaction: vi.fn().mockImplementation(async (fn) => fn(prisma)) });
  const sheet = { build: vi.fn().mockResolvedValue({ terminals: [{ key: 'SPLITTER_OUTPUT:port', fibers: [] }] }) };
  const service = new OpticalConnectionsService(client as never, {} as never, sheet as never);
  return { prisma, sheet, service };
}
const dto = { deviceType: 'NAP', deviceId: 'nap', fiberId: 'f10', terminalKey: 'SPLITTER_OUTPUT:port' };
describe('elección de cualquier hilo del cable trazado', () => {
  it('conecta un hilo cubierto y valida dentro de la transacción', async () => {
    const { service, prisma, sheet } = setup();
    await service.createFiberLink(dto);
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.box.findUnique.mock.invocationCallOrder[0]);
    expect(prisma.cableConnection.findFirst.mock.calls[0][0].where).toMatchObject({ fiberFrom: { lte: 10 }, fiberTo: { gte: 10 } });
    expect(sheet.build.mock.calls[0][4]).toBe(prisma);
    expect(prisma.opticalConnection.create.mock.calls[0][0].data).toMatchObject({ sourceFiberId: 'f10', targetFiberId: 'f10' });
    expect(prisma.splitterPort.update).toHaveBeenCalledWith({ where: { id: 'port' }, data: { status: 'USED' } });
  });
  it('rechaza un hilo de un cable que no toca la caja', async () => {
    const { service, prisma } = setup();
    prisma.cableConnection.findFirst.mockResolvedValue(null as never);
    await expect(service.createFiberLink(dto)).rejects.toThrow('no llega a este dispositivo');
    expect(prisma.opticalConnection.create).not.toHaveBeenCalled();
  });
  it('rechaza una salida de splitter ocupada', async () => {
    const { service, prisma, sheet } = setup();
    sheet.build.mockResolvedValue({ terminals: [{ key: 'SPLITTER_OUTPUT:port', fibers: [{ fiberId: 'other1' }, { fiberId: 'other2' }] }] } as never);
    await expect(service.createFiberLink(dto)).rejects.toThrow('ya tiene su hilo conectado');
    expect(prisma.opticalConnection.create).not.toHaveBeenCalled();
  });
  it('rechaza identificar una salida como entrada', async () => {
    const { service, prisma } = setup();
    await expect(service.createFiberLink({ ...dto, terminalKey: 'SPLITTER_INPUT:port' })).rejects.toThrow('puerto de splitter');
    expect(prisma.opticalConnection.create).not.toHaveBeenCalled();
  });
  it('rechaza un puerto de splitter reservado', async () => {
    const { service, prisma } = setup();
    prisma.splitterPort.findUnique.mockResolvedValue({ id: 'port', portType: 'OUTPUT', number: 1, status: 'RESERVED', splitter: { boxId: 'nap', code: 'SPL' } } as never);
    await expect(service.createFiberLink(dto)).rejects.toThrow('no está libre');
    expect(prisma.opticalConnection.create).not.toHaveBeenCalled();
  });
  it('rechaza un hilo usado en una conexión entre puertos', async () => {
    const { service, prisma } = setup();
    prisma.opticalConnection.findMany.mockResolvedValue([{ sourceFiberId: 'f10', targetFiberId: null,
      sourceTermination: { entityType: 'BOX_PORT', entityId: 'p1' }, targetTermination: { entityType: 'BOX_PORT', entityId: 'p2' } }] as never);
    await expect(service.createFiberLink(dto)).rejects.toThrow('ya está en otro puerto');
    expect(prisma.opticalConnection.create).not.toHaveBeenCalled();
  });
  it('permite conectar el lado libre de un hilo de paso a otro splitter', async () => {
    const { service, prisma, sheet } = setup();
    prisma.box.findUnique.mockResolvedValue({ id: 'nap', type: 'MANGA' });
    prisma.cableConnection.findFirst.mockResolvedValue({ id: 'assignment', fiberFrom: 1, fiberTo: 12, role: 'PASS' } as never);
    prisma.opticalConnection.findMany.mockResolvedValue([{ sourceTermination: { entityType: 'FIBER', entityId: 'f10' }, targetTermination: { entityType: 'SPLITTER_INPUT', entityId: 'in-other' } }] as never);
    sheet.build.mockResolvedValue({ terminals: [{ key: 'SPLITTER_OUTPUT:port', fibers: [], splitter: { id: 'other' } }] } as never);
    await expect(service.createFiberLink({ ...dto, deviceType: 'MANGA' })).resolves.toEqual({ id: 'link' });
  });
  it('rechaza conectar ambos lados del hilo al mismo splitter', async () => {
    const { service, prisma, sheet } = setup();
    prisma.box.findUnique.mockResolvedValue({ id: 'nap', type: 'MANGA' });
    prisma.cableConnection.findFirst.mockResolvedValue({ id: 'assignment', fiberFrom: 1, fiberTo: 12, role: 'PASS' } as never);
    prisma.opticalConnection.findMany.mockResolvedValue([{ sourceTermination: { entityType: 'FIBER', entityId: 'f10' }, targetTermination: { entityType: 'SPLITTER_INPUT', entityId: 'in' } }] as never);
    sheet.build.mockResolvedValue({ terminals: [
      { key: 'SPLITTER_INPUT:in', fibers: [{ fiberId: 'f10' }], splitter: { id: 'same' } },
      { key: 'SPLITTER_OUTPUT:port', fibers: [], splitter: { id: 'same' } },
    ] } as never);
    await expect(service.createFiberLink({ ...dto, deviceType: 'MANGA' })).rejects.toThrow('deben ser distintos');
    expect(prisma.opticalConnection.create).not.toHaveBeenCalled();
  });
});
