import { describe, expect, it, vi } from 'vitest';
import { BoxesService } from './boxes.service.js';

function setup() {
  const box = { id: 'manga', type: 'MANGA', mangaType: 'DISTRIBUCION', latitude: 0, longitude: 0, deletedAt: null };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    box: { findUnique: vi.fn().mockResolvedValue(box), update: vi.fn().mockResolvedValue(box) },
    cableConnection: { findFirst: vi.fn().mockResolvedValue(null) },
    splitter: { findMany: vi.fn().mockResolvedValue([{ id: 'splitter', ports: [{ id: 'out', status: 'FREE' }] }]), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    opticalTermination: { findMany: vi.fn().mockResolvedValue([]) },
    fiberSegment: { findFirst: vi.fn().mockResolvedValue(null) },
    opticalConnection: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const db = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  const poles = { nearestTo: vi.fn().mockResolvedValue([{ id: 'p' }]) };
  return { tx, service: new BoxesService(db as never, poles as never, {} as never) };
}

describe('protección de manga y empalmes', () => {
  it('impide mover una manga conectada y conserva la conexión', async () => {
    const { service, tx } = setup();
    tx.cableConnection.findFirst.mockResolvedValue({ id: 'link' } as never);
    await expect(service.update('manga', { latitude: 1 })).rejects.toThrow('manga conectada');
    expect(tx.box.update).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
  it('actualiza la geometría al cambiar solo una coordenada de una manga libre', async () => {
    const { service, tx } = setup();
    await service.update('manga', { latitude: 1 });
    expect(tx.box.update).toHaveBeenCalledOnce();
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
  });
  it('no retira un splitter si tiene una asignación del inspector aunque su estado diga libre', async () => {
    const { service, tx } = setup();
    tx.opticalTermination.findMany.mockResolvedValue([{ id: 'term' }] as never);
    tx.fiberSegment.findFirst.mockResolvedValue({ id: 'segment' } as never);
    await expect(service.update('manga', { mangaType: 'EMPALME' })).rejects.toThrow('hilos asignados');
    expect(tx.splitter.updateMany).not.toHaveBeenCalled();
    expect(tx.box.update).not.toHaveBeenCalled();
  });
  it('no retira un splitter con conexiones aunque su estado diga libre', async () => {
    const { service, tx } = setup();
    tx.opticalConnection.findFirst.mockResolvedValue({ id: 'link' } as never);
    await expect(service.update('manga', { mangaType: 'EMPALME' })).rejects.toThrow('conexiones activas');
    expect(tx.splitter.updateMany).not.toHaveBeenCalled();
  });
  it('cambia una manga libre de distribución a empalme en la misma transacción', async () => {
    const { service, tx } = setup();
    await service.update('manga', { mangaType: 'EMPALME' });
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.splitter.updateMany).toHaveBeenCalledOnce();
    expect(tx.box.update).toHaveBeenCalledOnce();
  });
});
