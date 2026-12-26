import { describe, expect, it, vi } from 'vitest';
import { SplittersService } from './splitters.service.js';

function setup() {
  const box = { id: 'nap', code: 'NAP', type: 'NAP', mangaType: null, projectId: 'project', deletedAt: null };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    box: { findUnique: vi.fn().mockResolvedValue(box), update: vi.fn().mockResolvedValue({}) },
    splitter: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 's' }),
      aggregate: vi.fn().mockResolvedValue({ _sum: { outputCount: 8 } }),
    },
  };
  const prisma = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  return { tx, service: new SplittersService(prisma as never, {} as never) };
}

describe('creación de splitters', () => {
  it('bloquea la caja y guarda puertos y capacidad en la misma transacción', async () => {
    const { tx, service } = setup();
    await service.create({ boxId: 'nap', ratio: '1:8' });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.box.findUnique.mock.invocationCallOrder[0]);
    expect(tx.splitter.create.mock.calls[0][0].data.ports.create).toHaveLength(9);
    expect(tx.box.update).toHaveBeenCalledWith({ where: { id: 'nap' }, data: { capacity: 8 } });
  });

  it('rechaza superar la capacidad de la NAP antes de crear puertos', async () => {
    const { tx, service } = setup();
    tx.splitter.findMany.mockResolvedValue([{ outputCount: 16 }] as never);
    await expect(service.create({ boxId: 'nap', ratio: '1:8' })).rejects.toThrow('máximo 16');
    expect(tx.splitter.create).not.toHaveBeenCalled();
  });
});
