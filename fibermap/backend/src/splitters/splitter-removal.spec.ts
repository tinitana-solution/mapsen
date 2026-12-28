import { describe, expect, it, vi } from 'vitest';
import { SplittersService } from './splitters.service.js';

function setup() {
  const splitter = { id: 's', code: 'S', boxId: 'mg', deletedAt: null, ports: [{ id: 'p' }] };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    splitter: { findUnique: vi.fn().mockResolvedValue(splitter), update: vi.fn().mockResolvedValue({ ...splitter, deletedAt: new Date() }) },
    opticalTermination: { findMany: vi.fn().mockResolvedValue([]) },
    fiberSegment: { findFirst: vi.fn().mockResolvedValue(null) },
    opticalConnection: { findMany: vi.fn().mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]) },
    box: { findUnique: vi.fn().mockResolvedValue({ type: 'MANGA' }) },
  };
  const prisma = { splitter: { findUnique: vi.fn().mockResolvedValue(splitter) }, $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  const connections = { removeInTransaction: vi.fn().mockResolvedValue({}) };
  return { tx, connections, service: new SplittersService(prisma as never, connections as never) };
}

describe('eliminación de splitter', () => {
  it('rechaza eliminar un splitter conectado sin confirmación', async () => {
    const { service, tx, connections } = setup();
    await expect(service.remove('s')).rejects.toThrow('conexión(es) activa(s)');
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.opticalConnection.findMany.mock.invocationCallOrder[0]);
    expect(connections.removeInTransaction).not.toHaveBeenCalled();
    expect(tx.splitter.update).not.toHaveBeenCalled();
  });

  it('elimina las conexiones y el splitter en la misma transacción', async () => {
    const { service, tx, connections } = setup();
    await service.remove('s', true);
    expect(connections.removeInTransaction.mock.calls).toEqual([['c1', tx], ['c2', tx]]);
    expect(tx.splitter.update).toHaveBeenCalledOnce();
  });

  it('no elimina ni forzado un splitter asignado desde el inspector', async () => {
    const { service, tx } = setup();
    tx.opticalTermination.findMany.mockResolvedValue([{ id: 'term' }] as never);
    tx.fiberSegment.findFirst.mockResolvedValue({ id: 'segment' } as never);
    await expect(service.remove('s', true)).rejects.toThrow('hilos asignados');
    expect(tx.splitter.update).not.toHaveBeenCalled();
  });

  it('no elimina el splitter si falla una conexión', async () => {
    const { service, tx, connections } = setup();
    connections.removeInTransaction.mockRejectedValueOnce(new Error('fallo'));
    await expect(service.remove('s', true)).rejects.toThrow('fallo');
    expect(tx.splitter.update).not.toHaveBeenCalled();
  });
});
