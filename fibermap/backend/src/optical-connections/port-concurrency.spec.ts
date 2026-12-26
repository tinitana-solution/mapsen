import { describe, expect, it, vi } from 'vitest';
import { OpticalConnectionsService } from './optical-connections.service.js';

describe('transacciones de conexiones por puerto', () => {
  it('valida y conecta puertos dentro del bloqueo de la manga', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      box: { findUnique: vi.fn().mockResolvedValue({ id: 'mg', type: 'MANGA' }), update: vi.fn().mockResolvedValue({}) },
      boxPort: { findUnique: vi.fn().mockResolvedValue({ id: 'p', boxId: 'mg' }), update: vi.fn().mockResolvedValue({}), findMany: vi.fn().mockResolvedValue([{ boxId: 'mg' }]), count: vi.fn().mockResolvedValue(1) },
      splitterPort: { findUnique: vi.fn().mockResolvedValue({ id: 'out', portType: 'OUTPUT', splitter: { boxId: 'mg' } }), update: vi.fn().mockResolvedValue({}) },
      opticalTermination: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockImplementation(async ({ data }) => ({ id: data.entityId })) },
      opticalConnection: { create: vi.fn().mockResolvedValue({ id: 'link' }) },
    };
    const prisma = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
    const validator = { validateNoCycles: vi.fn(), validateTerminationAvailability: vi.fn() };
    const service = new OpticalConnectionsService(prisma as never, validator as never, {} as never);
    await service.create({ boxId: 'mg', sourceType: 'BOX_PORT', sourceId: 'p', targetType: 'SPLITTER_OUTPUT', targetId: 'out' });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.box.findUnique.mock.invocationCallOrder[0]);
    expect(validator.validateNoCycles).toHaveBeenCalledWith('p', 'out', tx);
    expect(validator.validateTerminationAvailability).toHaveBeenCalledWith('out', tx);
    expect(tx.opticalConnection.create).toHaveBeenCalledOnce();
    expect(tx.splitterPort.update).toHaveBeenCalledWith({ where: { id: 'out' }, data: { status: 'USED' } });
  });

  it('libera el puerto y elimina el enlace en la misma transacción', async () => {
    const link = { id: 'link', deletedAt: null, sourceTerminationId: 'f', targetTerminationId: 'p',
      sourceTermination: { entityType: 'FIBER', entityId: 'fiber', boxId: 'mg' },
      targetTermination: { entityType: 'SPLITTER_OUTPUT', entityId: 'out', boxId: 'mg' } };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      opticalConnection: { findUnique: vi.fn().mockResolvedValue(link), count: vi.fn().mockResolvedValue(0), update: vi.fn().mockResolvedValue({ id: 'link' }) },
      splitterPort: { update: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { opticalConnection: { findUnique: vi.fn().mockResolvedValue(link) }, $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
    const service = new OpticalConnectionsService(prisma as never, {} as never, {} as never);
    await service.remove('link');
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.opticalConnection.count.mock.invocationCallOrder[0]);
    expect(tx.splitterPort.update).toHaveBeenCalledWith({ where: { id: 'out' }, data: { status: 'FREE' } });
    expect(tx.opticalConnection.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'link' }, data: expect.objectContaining({ status: 'REMOVED' }) }));
  });
});
