import { describe, expect, it, vi } from 'vitest';
import { BoxesService } from './boxes.service.js';

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ geojson: JSON.stringify({ type: 'LineString', coordinates: [[0, 0], [0, 0.001]] }) }]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    cable: { findUnique: vi.fn().mockResolvedValue({ id: 'cable', projectId: 'project', fiberCount: 6, deletedAt: null }), update: vi.fn().mockResolvedValue({}) },
    cableRouteNode: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(null) },
    cableConnection: {
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      create: vi.fn().mockResolvedValue({}),
    },
    box: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({ id: 'splice', ...data })),
    },
    odf: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const prisma = { $transaction: vi.fn().mockImplementation((operation) => operation(tx)) };
  const service = new BoxesService(prisma as never, {} as never, {} as never);
  return { tx, service };
}

describe('manga de empalme sobre una fibra', () => {
  it('proyecta la manga al cable y conecta todos sus hilos en una transacción', async () => {
    const { tx, service } = setup();
    const result = await service.create({ name: 'M-1', type: 'MANGA', mangaType: 'EMPALME', lat: 0.0005, lng: 0.00001, cableId: 'cable' });
    expect(Number(result.latitude)).toBeCloseTo(0.0005, 8);
    expect(Number(result.longitude)).toBeCloseTo(0, 8);
    expect(tx.cableConnection.create).toHaveBeenCalledWith({
      data: { cableId: 'cable', elementType: 'MANGA', elementId: 'splice', sequence: 0, role: 'PASS', fiberFrom: 1, fiberTo: 6 },
    });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it('permite crear una manga de distribución sobre una fibra', async () => {
    const { service, tx } = setup();
    await service.create({ name: 'M-1', type: 'MANGA', mangaType: 'DISTRIBUCION', lat: .0005, lng: 0, cableId: 'cable' });
    expect(tx.box.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ mangaType: 'DISTRIBUCION' }) }));
    expect(tx.cableConnection.create).toHaveBeenCalledOnce();
  });

  it('conecta las fibras seleccionadas a la misma manga', async () => {
    const { service, tx } = setup();
    await service.create({ name: 'M-1', type: 'MANGA', mangaType: 'DISTRIBUCION', lat: .0005, lng: 0, cableId: 'cable', additionalCableIds: ['second'] });
    expect(tx.cableConnection.create.mock.calls.map(([args]) => args.data.cableId)).toEqual(['cable', 'second']);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
  });

  it('rechaza fibras adicionales alejadas sin crear la manga', async () => {
    const { service, tx } = setup();
    tx.$queryRaw.mockImplementation(async (_query, id) => [{ geojson: JSON.stringify({ type: 'LineString', coordinates: id === 'second' ? [[1, 1], [1, 1.001]] : [[0, 0], [0, .001]] }) }]);
    await expect(service.create({ name: 'M-1', type: 'MANGA', mangaType: 'DISTRIBUCION', lat: .0005, lng: 0, cableId: 'cable', additionalCableIds: ['second'] })).rejects.toThrow('deben pasar');
    expect(tx.box.create).not.toHaveBeenCalled();
  });

  it('rechaza seleccionar la misma fibra dos veces', async () => {
    const { service, tx } = setup();
    await expect(service.create({ name: 'M-1', type: 'MANGA', mangaType: 'DISTRIBUCION', lat: .0005, lng: 0, cableId: 'cable', additionalCableIds: ['cable'] })).rejects.toThrow('misma fibra');
    expect(tx.box.create).not.toHaveBeenCalled();
  });

  it('rechaza fibras adicionales de otro proyecto', async () => {
    const { service, tx } = setup();
    tx.cable.findUnique.mockImplementation(async ({ where }) => ({ id: where.id, projectId: where.id === 'second' ? 'otro' : 'project', fiberCount: 6, deletedAt: null }));
    await expect(service.create({ name: 'M-1', type: 'MANGA', mangaType: 'DISTRIBUCION', lat: .0005, lng: 0, cableId: 'cable', additionalCableIds: ['second'] })).rejects.toThrow('mismo proyecto');
    expect(tx.box.create).not.toHaveBeenCalled();
  });

  it('crea una manga en el corte y enlaza ambos extremos con la orientación correcta', async () => {
    const { service, tx } = setup();
    const marker = { id: 'cut', nodeType: 'CUT_MARKER', cableId: 'cable', nodeId: 'second', latitude: .001, longitude: 0 };
    tx.cableRouteNode.findUnique.mockResolvedValue(marker);
    tx.cableRouteNode.findMany.mockResolvedValue([marker]);
    tx.$queryRaw.mockImplementation(async (_query, id) => [{ geojson: JSON.stringify({ type: 'LineString', coordinates: id === 'second' ? [[0, .001], [0, .002]] : [[0, 0], [0, .001]] }) }]);
    await service.create({ name: 'M-1', type: 'MANGA', mangaType: 'EMPALME', lat: .001, lng: 0, cableId: 'cable', additionalCableIds: ['second'], cutMarkerId: 'cut' });
    expect(tx.cableConnection.create.mock.calls.map(([args]) => [args.data.cableId, args.data.role])).toEqual([['cable', 'END'], ['second', 'START']]);
    expect(tx.cable.update).toHaveBeenCalledWith({ where: { id: 'cable' }, data: { endNodeType: 'MANGA', endNodeId: 'splice' } });
    expect(tx.cable.update).toHaveBeenCalledWith({ where: { id: 'second' }, data: { startNodeType: 'MANGA', startNodeId: 'splice' } });
  });

  it('rechaza instalar una manga si falta uno de los tramos del corte', async () => {
    const { service, tx } = setup();
    tx.cableRouteNode.findUnique.mockResolvedValue({ id: 'cut', nodeType: 'CUT_MARKER', cableId: 'cable', nodeId: 'second', latitude: .001, longitude: 0 });
    await expect(service.create({ name: 'M-1', type: 'MANGA', mangaType: 'EMPALME', lat: .001, lng: 0, cableId: 'cable', cutMarkerId: 'cut' })).rejects.toThrow('dos tramos');
    expect(tx.box.create).not.toHaveBeenCalled();
  });

  it('rechaza un punto alejado del cable antes de crear la manga', async () => {
    const { service, tx } = setup();
    await expect(service.create({ name: 'M-1', type: 'MANGA', mangaType: 'EMPALME', lat: 0.0005, lng: 0.01, cableId: 'cable' })).rejects.toThrow('sobre el trazado');
    expect(tx.box.create).not.toHaveBeenCalled();
  });
});
