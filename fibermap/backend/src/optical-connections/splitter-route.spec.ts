import { describe, expect, it, vi } from 'vitest';
import { OpticalConnectionsService } from './optical-connections.service.js';

const dto = { deviceId: 'manga', sourceFiberId: 'entrada', targetFiberId: 'salida', splitterInputPortId: 'in', splitterOutputPortId: 'out' };
function setup() {
  const input = { id: 'in', splitterId: 's', portType: 'INPUT', status: 'FREE', splitter: { boxId: 'manga', deletedAt: null } };
  const output = { id: 'out', splitterId: 's', portType: 'OUTPUT', status: 'FREE', number: 1, splitter: { boxId: 'manga', deletedAt: null } };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    box: { findUnique: vi.fn().mockResolvedValue({ id: 'manga', type: 'MANGA', deletedAt: null }) },
    fiber: { findUnique: vi.fn().mockImplementation(async ({ where }) => ({ id: where.id, cableId: where.id + '-cable', number: 1, deletedAt: null })) },
    cableConnection: { findFirst: vi.fn().mockResolvedValue({ id: 'trayecto' }) },
    opticalTermination: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({ ...data, id: data.entityType + '-' + data.entityId })),
    },
    splitterPort: {
      findUnique: vi.fn().mockImplementation(async ({ where }) => where.id === 'in' ? input : output),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    opticalConnection: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({ ...data, id: 'connection-' + data.sourceTerminationId })),
    },
  };
  const prisma = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  return { tx, input, output, prisma, service: new OpticalConnectionsService(prisma as never, {} as never, {} as never) };
}

describe('primera etapa de sangrado con splitter', () => {
  it('bloquea la manga y guarda entrada y salida dentro de una transacción', async () => {
    const { service, tx, prisma } = setup();
    const result = await service.createFiberSplitterRoute(dto);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.opticalConnection.findFirst.mock.invocationCallOrder[0]);
    expect(tx.opticalConnection.create).toHaveBeenCalledTimes(2);
    expect(result.inputConnection).toMatchObject({ sourceFiberId: 'entrada' });
    expect(result.outputConnection).toMatchObject({ targetFiberId: 'salida' });
  });

  it('reutiliza una entrada conectada sin duplicarla', async () => {
    const { service, tx } = setup();
    tx.opticalConnection.findFirst.mockImplementation(async ({ where }) => where.targetTermination?.entityType === 'SPLITTER_INPUT'
      ? { sourceTermination: { entityType: 'FIBER', entityId: 'entrada' } } : null);
    const result = await service.createFiberSplitterRoute({ ...dto, sourceFiberId: undefined });
    expect(result.inputConnection).toBeNull();
    expect(tx.opticalConnection.create).toHaveBeenCalledTimes(1);
  });

  it('rechaza usar como salida el hilo que ya alimenta el splitter', async () => {
    const { service, tx } = setup();
    tx.opticalConnection.findFirst.mockImplementation(async ({ where }) => where.targetTermination?.entityType === 'SPLITTER_INPUT'
      ? { sourceTermination: { entityType: 'FIBER', entityId: 'salida' } } : null);
    await expect(service.createFiberSplitterRoute({ ...dto, sourceFiberId: undefined })).rejects.toThrow('deben ser distintos');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza una salida ocupada antes de escribir', async () => {
    const { service, tx } = setup();
    tx.opticalConnection.findFirst.mockImplementation(async ({ where }) => where.OR?.some((side: { targetTermination?: { entityType: string; entityId?: string } }) => side.targetTermination?.entityType === 'SPLITTER_OUTPUT' && side.targetTermination.entityId === 'out') ? { id: 'ocupada' } : null);
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('ya tiene un hilo conectado');
    expect(tx.opticalConnection.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: [
      { sourceTermination: { entityType: 'SPLITTER_OUTPUT', entityId: 'out', boxId: 'manga' } },
      { targetTermination: { entityType: 'SPLITTER_OUTPUT', entityId: 'out', boxId: 'manga' } },
    ] }) }));
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza puertos de splitters diferentes', async () => {
    const { service, tx, output } = setup();
    output.splitterId = 'otro';
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('mismo splitter');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza alimentar un splitter con un hilo ya unido a otra de sus salidas', async () => {
    const { service, tx } = setup();
    tx.splitterPort.findMany.mockResolvedValue([{ id: 'out-anterior' }] as never);
    tx.opticalConnection.findFirst.mockImplementation(async ({ where }) => where.OR?.some((side: { sourceTermination?: { entityType?: string; entityId?: { in?: string[] } }; targetTermination?: { entityId?: string } }) =>
      side.sourceTermination?.entityType === 'SPLITTER_OUTPUT' && side.sourceTermination.entityId?.in?.includes('out-anterior') && side.targetTermination?.entityId === 'entrada') ? { id: 'loop' } : null);
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('deben ser distintos');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza una salida reservada aunque no tenga conexiones', async () => {
    const { service, tx, output } = setup();
    output.status = 'RESERVED';
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('no está libre');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza una entrada reservada', async () => {
    const { service, tx, input } = setup();
    input.status = 'RESERVED';
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('está reservada');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza un cable que comienza en la manga como hilo de entrada', async () => {
    const { service, tx } = setup();
    tx.cableConnection.findFirst.mockResolvedValue({ id: 'trayecto', role: 'START' } as never);
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('lado seleccionado');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza un cable que termina en la manga como hilo de salida', async () => {
    const { service, tx } = setup();
    tx.cableConnection.findFirst.mockResolvedValueOnce({ id: 'entrada', role: 'PASS' } as never).mockResolvedValueOnce({ id: 'salida', role: 'END' } as never);
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('lado seleccionado');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza usar una salida antes de alimentar la entrada', async () => {
    const { service, tx } = setup();
    await expect(service.createFiberSplitterRoute({ ...dto, sourceFiberId: undefined })).rejects.toThrow('Primero conecta un hilo de entrada');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza un hilo que no llega a la manga', async () => {
    const { service, tx } = setup();
    tx.cableConnection.findFirst.mockResolvedValue(null);
    const extended = tx as typeof tx & { fiberSegment: object };
    tx.opticalTermination.findFirst.mockResolvedValue(null);
    Object.assign(tx.opticalTermination, { findMany: vi.fn().mockResolvedValue([]) });
    extended.fiberSegment = { findFirst: vi.fn().mockResolvedValue(null) };
    await expect(service.createFiberSplitterRoute(dto)).rejects.toThrow('no llega a esta caja');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });
});
