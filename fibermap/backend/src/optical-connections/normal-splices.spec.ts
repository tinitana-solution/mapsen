import { describe, expect, it, vi } from 'vitest';
import { OpticalConnectionsService } from './optical-connections.service.js';
import { ConnectionsTableService } from '../cables/connections-table.service.js';

function setup(mangaType = 'DISTRIBUCION_NORMAL') {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    box: { findUnique: vi.fn().mockResolvedValue({ id: 'mg', type: 'MANGA', mangaType }) },
    boxPort: { findUnique: vi.fn().mockResolvedValue({ id: 'otro-puerto', boxId: 'otra-caja' }) },
    fiber: { findUnique: vi.fn().mockImplementation(async ({ where }) => ({ id: where.id, cableId: where.id === 'a' ? 'in' : 'out', number: 1 })) },
    cableConnection: { findFirst: vi.fn().mockResolvedValue({ id: 'assignment' }) },
    opticalTermination: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockImplementation(async ({ data }) => ({ ...data, id: data.entityId })) },
    opticalConnection: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'splice' }) },
  };
  const prisma = { $transaction: vi.fn().mockImplementation(async (fn) => fn(tx)) };
  return { tx, service: new OpticalConnectionsService(prisma as never, {} as never, {} as never) };
}
const dto = { deviceType: 'MANGA', deviceId: 'mg', sourceFiberId: 'a', targetFiberId: 'b' };

describe('empalmes directos de mangas', () => {
  it.each(['DISTRIBUCION_NORMAL', 'PASO', 'EMPALME'])('guarda la continuidad sin crear puertos en %s', async (mangaType) => {
    const { service, tx } = setup(mangaType);
    await service.createFiberSplice(dto);
    expect(tx.opticalConnection.create.mock.calls[0][0].data).toMatchObject({ sourceFiberId: 'a', targetFiberId: 'b', sourceTerminationId: 'a', targetTerminationId: 'b', connectionType: 'DIRECT' });
    expect(tx.opticalTermination.create.mock.calls.map(([args]) => args.data.boxId)).toEqual(['mg', 'mg']);
    expect(tx.boxPort.findUnique).not.toHaveBeenCalled();
  });

  it('rechaza fusionar un hilo consigo mismo', async () => {
    const { service, tx } = setup();
    await expect(service.createFiberSplice({ ...dto, targetFiberId: 'a' })).rejects.toThrow('consigo mismo');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('rechaza un puerto que pertenece a otra caja', async () => {
    const { service, tx } = setup();
    await expect(service.create({ boxId: 'mg', sourceType: 'BOX_PORT', sourceId: 'otro-puerto', targetType: 'BOX_PORT', targetId: 'p2' })).rejects.toThrow('no pertenece a esta caja');
    expect(tx.opticalConnection.create).not.toHaveBeenCalled();
  });

  it('expone la fusión directa como un mapeo de continuidad', async () => {
    const prisma = {
      box: { findUnique: vi.fn().mockResolvedValue({ type: 'MANGA', mangaType: 'DISTRIBUCION_NORMAL', capacity: 0 }) },
      splitter: { findMany: vi.fn().mockResolvedValue([]) },
      boxPort: { findMany: vi.fn().mockResolvedValue([]) },
      opticalTermination: { findMany: vi.fn().mockResolvedValue([]) },
      opticalConnection: { findMany: vi.fn().mockResolvedValue([{ id: 's', sourceTermination: { entityType: 'FIBER', entityId: 'a' }, targetTermination: { entityType: 'FIBER', entityId: 'b' }, sourceFiberId: 'a', targetFiberId: 'b' }]) },
    };
    const table = new ConnectionsTableService(prisma as never);
    const result = await (table as unknown as { boxTerminals(id: string): Promise<{ terminals: unknown[]; fiberMappings: Array<{ id: string; inputFiberId: string; outputFiberId: string }> }> }).boxTerminals('mg');
    expect(result.terminals).toEqual([]);
    expect(result.fiberMappings).toEqual([{ id: 's', inputFiberId: 'a', outputFiberId: 'b' }]);
  });
});
