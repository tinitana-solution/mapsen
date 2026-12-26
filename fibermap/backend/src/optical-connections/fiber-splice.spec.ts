import { describe, expect, it, vi } from 'vitest';
import { OpticalConnectionsService } from './optical-connections.service.js';

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    box: { findUnique: vi.fn().mockResolvedValue({ id: 'mg', type: 'MANGA' }) },
    fiber: { findUnique: vi.fn().mockImplementation(async ({ where }) => ({ id: where.id, cableId: where.id, number: 1 })) },
    cableConnection: { findFirst: vi.fn().mockResolvedValue({ id: 'trazado' }) },
    opticalConnection: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'fusion' }) },
    opticalTermination: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({ id: data.entityId })),
    },
  };
  const prisma = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  return { tx, service: new OpticalConnectionsService(prisma as never, {} as never, {} as never) };
}

const dto = { deviceType: 'MANGA', deviceId: 'mg', sourceFiberId: 'entrada', targetFiberId: 'salida' };

describe('consistencia de empalmes directos y splitter', () => {
  it('bloquea la manga antes de validar y guardar los hilos', async () => {
    const { tx, service } = setup();
    await service.createFiberSplice(dto);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.box.findUnique.mock.invocationCallOrder[0]);
    expect(tx.opticalConnection.create).toHaveBeenCalledOnce();
  });

  it('rechaza una entrada que alimenta un splitter', async () => {
    const { tx, service } = setup();
    tx.opticalConnection.findFirst.mockImplementation(async ({ where }) =>
      where.OR?.some((item: { sourceTermination?: { entityId?: string }; targetTermination?: { entityType?: { not?: string } } }) =>
        item.sourceTermination?.entityId === 'entrada' && item.targetTermination?.entityType?.not === 'SPLITTER_OUTPUT') ? { id: 'ocupada' } : null);
    await expect(service.createFiberSplice(dto)).rejects.toThrow('entrada ya está conectado');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza una salida conectada manualmente a un splitter', async () => {
    const { tx, service } = setup();
    tx.opticalConnection.findFirst.mockImplementation(async ({ where }) =>
      where.OR?.some((item: { sourceTermination?: { entityId: string }; targetTermination?: { entityType: string } }) =>
        item.sourceTermination?.entityId === 'salida' && item.targetTermination?.entityType === 'SPLITTER_OUTPUT') ? { id: 'ocupada' } : null);
    await expect(service.createFiberSplice(dto)).rejects.toThrow('salida ya recibe');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });
});
