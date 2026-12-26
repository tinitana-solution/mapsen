import { describe, expect, it, vi } from 'vitest';
import { FibersService } from './fibers.service.js';

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    fiber: { findUnique: vi.fn().mockResolvedValue({ id: 'fiber', cableId: 'cable' }), update: vi.fn().mockResolvedValue({}) },
    cable: { findUnique: vi.fn().mockResolvedValue({ id: 'cable', startNodeId: 'a', startNodeType: 'MANGA', endNodeId: 'b', endNodeType: 'MANGA' }) },
    box: { findUnique: vi.fn().mockResolvedValue({ type: 'MANGA' }) },
    splitterPort: { findUnique: vi.fn().mockImplementation(async ({ where }) => ({ id: where.id, portType: where.id === 'out' ? 'OUTPUT' : 'INPUT', splitter: { boxId: where.id === 'out' ? 'a' : 'b' } })) },
    opticalTermination: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({ id: `term-${data.entityId}` })),
      findMany: vi.fn().mockResolvedValue([{ id: 'term-out' }, { id: 'term-in' }]),
    },
    opticalConnection: { findFirst: vi.fn().mockResolvedValue(null) },
    fiberSegment: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({ id: 'segment' }), update: vi.fn().mockResolvedValue({}) },
  };
  const prisma = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  return { tx, prisma, service: new FibersService(prisma as never) };
}
const source = { type: 'SPLITTER_OUTPUT', entityId: 'out', boxId: 'a', portIdentifier: 'OUT 1' };
const target = { type: 'SPLITTER_INPUT', entityId: 'in', boxId: 'b', portIdentifier: 'IN 1' };

describe('direccionamiento de extremos de fibra', () => {
  it('guarda extremos y configuración bajo los mismos bloqueos y transacción', async () => {
    const { service, tx } = setup();
    await service.setTerminations('fiber', { source, target, configuration: { label: 'Servicio' } });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.fiberSegment.create).toHaveBeenCalledOnce();
    expect(tx.fiber.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ label: 'Servicio' }) }));
  });
  it('rechaza un splitter de sentido equivocado', async () => {
    const { service, prisma } = setup();
    await expect(service.setTerminations('fiber', { source: { ...source, type: 'SPLITTER_INPUT' }, target })).rejects.toThrow('sale de una salida');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('rechaza un puerto que no corresponde al tipo declarado', async () => {
    const { service, tx } = setup();
    tx.splitterPort.findUnique.mockResolvedValueOnce({ portType: 'INPUT', splitter: { boxId: 'a' } } as never);
    await expect(service.setTerminations('fiber', { source, target })).rejects.toThrow('puerto de splitter seleccionado');
    expect(tx.fiberSegment.create).not.toHaveBeenCalled();
  });
  it('no guarda configuración si el hilo o el puerto ya tienen una conexión', async () => {
    const { service, tx } = setup();
    tx.opticalConnection.findFirst.mockResolvedValue({ id: 'connection' } as never);
    await expect(service.setTerminations('fiber', { source, target, configuration: { label: 'No guardar' } })).rejects.toThrow('ya tiene una conexión');
    expect(tx.fiber.update).not.toHaveBeenCalled();
  });
  it('libera la asignación sin eliminar el registro y rechaza múltiples segmentos', async () => {
    const { service, tx } = setup();
    tx.fiberSegment.findMany.mockResolvedValueOnce([{ id: 'segment' }] as never);
    await expect(service.removeTerminations('fiber')).resolves.toEqual({ removed: true });
    expect(tx.fiberSegment.update).toHaveBeenCalledWith({ where: { id: 'segment' }, data: { status: 'REMOVED' } });
    tx.fiberSegment.findMany.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }] as never);
    await expect(service.removeTerminations('fiber')).rejects.toThrow('varios segmentos activos');
  });
});
