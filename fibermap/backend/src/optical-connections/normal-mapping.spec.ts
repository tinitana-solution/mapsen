import { describe, expect, it, vi } from 'vitest';
import { OpticalConnectionsService } from './optical-connections.service.js';

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    box: { findUnique: vi.fn().mockResolvedValue({ id: 'mg', type: 'MANGA', mangaType: 'PASO' }) },
    fiber: { findUnique: vi.fn().mockImplementation(async ({ where }) => ({ id: where.id, cableId: 'c1', number: Number(where.id.slice(1)) })) },
    cableConnection: { findFirst: vi.fn().mockResolvedValue({ id: 'stop', role: 'PASS', fiberFrom: 1, fiberTo: 12 }), update: vi.fn() },
    opticalConnection: { findFirst: vi.fn().mockResolvedValue(null), updateMany: vi.fn(), create: vi.fn().mockImplementation(async ({ data }) => data) },
    opticalTermination: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockImplementation(async ({ data }) => ({ id: `${data.entityType}:${data.entityId}` })) },
    fiberSegment: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const prisma = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  return { tx, service: new OpticalConnectionsService(prisma as never, {} as never, {} as never) };
}
const dto = { boxId: 'mg', sourceFiberId: 'f1', targetFiberId: 'f12' };

describe('adaptador de mapeo directo', () => {
  it('registra entrada y salida mediante el mismo contrato que el editor', async () => {
    const { tx, service } = setup();
    const result = await service.setNormalMapping(dto);
    expect(result).toMatchObject({ sourceFiberId: 'f1', targetFiberId: 'f12', connectionType: 'DIRECT' });
    expect(tx.opticalConnection.create).toHaveBeenCalledOnce();
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.opticalConnection.create.mock.invocationCallOrder[0]);
  });
  it('no intercambia conexiones ni amplía rangos de forma implícita', async () => {
    const { tx, service } = setup();
    await service.setNormalMapping(dto);
    expect(tx.cableConnection.update).not.toHaveBeenCalled();
    expect(tx.opticalConnection.updateMany).not.toHaveBeenCalled();
    expect(tx.opticalConnection.create).toHaveBeenCalledOnce();
  });
  it('rechaza datos incompletos antes de iniciar una transacción', async () => {
    const { tx, service } = setup();
    await expect(service.setNormalMapping({ ...dto, boxId: ' ' })).rejects.toThrow('Indica la manga');
    await expect(service.setNormalMapping(null)).rejects.toThrow('Indica la manga');
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
  it('rechaza fusionar un hilo consigo mismo', async () => {
    const { tx, service } = setup();
    await expect(service.setNormalMapping({ ...dto, targetFiberId: 'f1' })).rejects.toThrow('consigo mismo');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });
  it('rechaza hilos fuera del rango sin modificar la asignación', async () => {
    const { tx, service } = setup();
    tx.cableConnection.findFirst.mockResolvedValue(null as never);
    await expect(service.setNormalMapping(dto)).rejects.toThrow('no llega a esta caja');
    expect(tx.cableConnection.update).not.toHaveBeenCalled();
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });
  it('rechaza una entrada ocupada sin reemplazar su conexión', async () => {
    const { tx, service } = setup();
    tx.opticalConnection.findFirst.mockResolvedValueOnce({ id: 'ocupada' } as never);
    await expect(service.setNormalMapping(dto)).rejects.toThrow('entrada ya está conectado');
    expect(tx.opticalConnection.updateMany).not.toHaveBeenCalled();
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });
});
