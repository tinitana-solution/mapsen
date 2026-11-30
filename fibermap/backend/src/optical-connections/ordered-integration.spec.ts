import { describe, expect, it, vi } from 'vitest';
import { orderedGroups } from './ordered-integration.js';
import { OpticalConnectionsService } from './optical-connections.service.js';

describe('integración de fibras en orden', () => {
  it('reparte 24 salidas por orden entre 12 entradas', () => {
    const input = Array.from({ length: 12 }, (_, i) => i + 1);
    const output = Array.from({ length: 24 }, (_, i) => i + 1);
    const groups = orderedGroups(input, output);
    expect(groups).toHaveLength(12);
    expect(groups[0]).toEqual({ input: 1, outputs: [1, 2], ratio: '1:8' });
    expect(groups[11]).toEqual({ input: 12, outputs: [23, 24], ratio: '1:8' });
  });
  it('reparte los sobrantes entre las primeras entradas y conserva el orden', () => {
    expect(orderedGroups([1, 2, 3], [1, 2, 3, 4, 5, 6, 7]).map(group => group.outputs)).toEqual([[1, 2, 3], [4, 5], [6, 7]]);
  });
  it('usa 1:16 cuando se necesitan más de ocho salidas', () => {
    expect(orderedGroups([1], Array.from({ length: 9 }, (_, i) => i + 1))[0].ratio).toBe('1:16');
  });
  it('rechaza cantidades que no cubren todos los hilos o exceden 16 salidas por entrada', () => {
    expect(() => orderedGroups([], [1])).toThrow();
    expect(() => orderedGroups([1, 2], [1])).toThrow();
    expect(() => orderedGroups([1], Array.from({ length: 17 }, (_, i) => i))).toThrow();
  });
});

describe('persistencia de integración en orden', () => {
  function setup() {
    let nextId = 0;
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      box: { findFirst: vi.fn().mockResolvedValue({ id: 'm', code: 'M', projectId: 'p' }) },
      cableConnection: { findMany: vi.fn().mockResolvedValue([{ cableId: 'in', fiberFrom: 1, fiberTo: 1 }, { cableId: 'out', fiberFrom: 1, fiberTo: 2 }]) },
      fiber: { findMany: vi.fn().mockImplementation(({ where }) => Promise.resolve(where.cableId === 'in' ? [{ id: 'i1', number: 1 }] : [{ id: 'o1', number: 1 }, { id: 'o2', number: 2 }])) },
      opticalConnection: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      splitter: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ ports: [{ id: 'pi', portType: 'INPUT', number: 1 }, { id: 'po1', portType: 'OUTPUT', number: 1 }, { id: 'po2', portType: 'OUTPUT', number: 2 }] }) },
      opticalTermination: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockImplementation(() => Promise.resolve({ id: `t${++nextId}` })) },
      splitterPort: { update: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { $transaction: vi.fn().mockImplementation((fn) => fn(tx)) };
    return { tx, service: new OpticalConnectionsService(prisma as never, {} as never, {} as never) };
  }
  it('conecta entrada y salidas en orden dentro de una transacción', async () => {
    const { tx, service } = setup();
    await expect(service.createOrderedIntegration({ deviceId: 'm', inputCableId: 'in', outputCableId: 'out' })).resolves.toEqual({ inputs: 1, outputs: 2, splitters: 1 });
    expect(tx.opticalConnection.create.mock.calls.map(([args]) => args.data.sourceFiberId)).toEqual(['i1', 'o1', 'o2']);
    expect(tx.splitterPort.update.mock.calls.map(([args]) => args.where.id)).toEqual(['pi', 'po1', 'po2']);
  });
  it('rechaza hilos con conexiones existentes antes de crear splitters', async () => {
    const { tx, service } = setup();
    tx.opticalConnection.findFirst.mockResolvedValue({ id: 'occupied' });
    await expect(service.createOrderedIntegration({ deviceId: 'm', inputCableId: 'in', outputCableId: 'out' })).rejects.toThrow('conexiones');
    expect(tx.splitter.create).not.toHaveBeenCalled();
  });
  it('rechaza inventario incompleto antes de crear splitters', async () => {
    const { tx, service } = setup();
    tx.fiber.findMany.mockResolvedValue([]);
    await expect(service.createOrderedIntegration({ deviceId: 'm', inputCableId: 'in', outputCableId: 'out' })).rejects.toThrow('inventario');
    expect(tx.splitter.create).not.toHaveBeenCalled();
  });
});
