import { describe, expect, it, vi } from 'vitest';
import { OpticalConnectionsService } from './optical-connections.service.js';

function setup() {
  const cables = [
    { cableId: 'in', role: 'END', fiberFrom: 1, fiberTo: 3 },
    { cableId: 'out', role: 'START', fiberFrom: 1, fiberTo: 3 },
  ];
  const fibers = ['in', 'out'].flatMap((cableId) => [1, 2, 3].map((number) => ({ id: `${cableId}-${number}`, cableId, number })));
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    cableConnection: { findMany: vi.fn().mockResolvedValue(cables) },
    fiber: { findMany: vi.fn().mockResolvedValue(fibers) },
    opticalConnection: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({}) },
    opticalTermination: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({ id: data.entityId })),
    },
  };
  const prisma = {
    cableConnection: { findMany: vi.fn().mockResolvedValue([{ elementId: 'manga' }]) },
    box: { findMany: vi.fn().mockResolvedValue([{ id: 'manga' }]) },
    $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)),
  };
  const service = new OpticalConnectionsService(prisma as never, {} as never, {} as never);
  const link = vi.spyOn(service, 'createFiberLink');
  return { tx, prisma, service, link };
}

const term = (entityType: string, entityId: string) => ({ entityType, entityId });

describe('asignación segura al trazar', () => {
  it('no crea puertos ni conexiones ópticas en un trayecto sin mangas de empalme', async () => {
    const { service, prisma, link } = setup();
    prisma.box.findMany.mockResolvedValue([]);
    await expect(service.assignCablePorts('cable')).resolves.toMatchObject({ assignedPorts: 0 });
    expect(prisma.box.findMany.mock.calls[0][0].where).toMatchObject({ type: 'MANGA', mangaType: 'EMPALME' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(link).not.toHaveBeenCalled();
  });

  it('conecta solamente hilos del mismo número cuando hay una entrada y una salida', async () => {
    const { service, tx, link } = setup();
    await expect(service.assignCablePorts('out')).resolves.toMatchObject({ assignedPorts: 3 });
    expect(tx.opticalConnection.create.mock.calls.map(([args]) => [args.data.sourceFiberId, args.data.targetFiberId])).toEqual([
      ['in-1', 'out-1'], ['in-2', 'out-2'], ['in-3', 'out-3'],
    ]);
    expect(link).not.toHaveBeenCalled();
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.opticalConnection.findMany.mock.invocationCallOrder[0]);
  });

  it('no conecta hilos fuera de la intersección de los rangos', async () => {
    const { service, tx } = setup();
    tx.cableConnection.findMany.mockResolvedValue([
      { cableId: 'in', role: 'END', fiberFrom: 2, fiberTo: 3 },
      { cableId: 'out', role: 'START', fiberFrom: 1, fiberTo: 2 },
    ]);
    tx.fiber.findMany.mockResolvedValue([{ id: 'in-2', cableId: 'in', number: 2 }, { id: 'out-2', cableId: 'out', number: 2 }]);
    await expect(service.assignCablePorts('out')).resolves.toMatchObject({ assignedPorts: 1 });
    expect(tx.opticalConnection.create.mock.calls[0][0].data).toMatchObject({ sourceFiberId: 'in-2', targetFiberId: 'out-2' });
    expect(tx.fiber.findMany.mock.calls[0][0].where.number).toEqual({ gte: 2, lte: 2 });
  });

  it('no crea empalmes si los rangos no se superponen', async () => {
    const { service, tx } = setup();
    tx.cableConnection.findMany.mockResolvedValue([
      { cableId: 'in', role: 'END', fiberFrom: 1, fiberTo: 1 },
      { cableId: 'out', role: 'START', fiberFrom: 2, fiberTo: 3 },
    ]);
    await expect(service.assignCablePorts('out')).resolves.toMatchObject({ assignedPorts: 0 });
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it.each([
    [term('FIBER', 'in-1'), term('FIBER', 'out-2')],
    [term('FIBER', 'in-1'), term('SPLITTER_OUTPUT', 'port')],
    [term('SPLITTER_OUTPUT', 'port'), term('FIBER', 'out-2')],
    [term('FIBER', 'out-2'), term('SPLITTER_OUTPUT', 'port')],
  ])('respeta las terminaciones ocupadas en cualquier dirección', async (sourceTermination, targetTermination) => {
    const { service, tx } = setup();
    tx.opticalConnection.findMany.mockResolvedValue([{ sourceTermination, targetTermination }] as never);
    await service.assignCablePorts('out');
    const created = tx.opticalConnection.create.mock.calls.map(([args]) => args.data);
    for (const end of [sourceTermination, targetTermination]) {
      if (end.entityType === 'FIBER') expect(created.some((item) => item.sourceFiberId === end.entityId || item.targetFiberId === end.entityId)).toBe(false);
    }
    expect(tx.opticalConnection.findMany.mock.calls[0][0].where.OR).toEqual([{ sourceTermination: { boxId: 'manga' } }, { targetTermination: { boxId: 'manga' } }]);
  });

  it('respeta hilos indicados en conexiones entre puertos', async () => {
    const { service, tx } = setup();
    tx.opticalConnection.findMany.mockResolvedValue([{
      sourceTermination: term('BOX_PORT', 'p1'), targetTermination: term('BOX_PORT', 'p2'),
      sourceFiberId: 'in-1', targetFiberId: 'out-2',
    }] as never);
    await expect(service.assignCablePorts('out')).resolves.toMatchObject({ assignedPorts: 1 });
    expect(tx.opticalConnection.create.mock.calls[0][0].data).toMatchObject({ sourceFiberId: 'in-3', targetFiberId: 'out-3' });
  });

  it.each([
    [{ cableId: 'in', role: 'START', fiberFrom: 1, fiberTo: 3 }, { cableId: 'out', role: 'START', fiberFrom: 1, fiberTo: 3 }],
    [{ cableId: 'in', role: 'PASS', fiberFrom: 1, fiberTo: 3 }, { cableId: 'out', role: 'START', fiberFrom: 1, fiberTo: 3 }],
    [{ cableId: 'in', role: 'END', fiberFrom: 1, fiberTo: 3 }],
  ])('no decide por el usuario cuando la dirección es ambigua', async (...cables) => {
    const { service, tx } = setup();
    tx.cableConnection.findMany.mockResolvedValue(cables);
    await expect(service.assignCablePorts('out')).resolves.toMatchObject({ assignedPorts: 0 });
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });
});
