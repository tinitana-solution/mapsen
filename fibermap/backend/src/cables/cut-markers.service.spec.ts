import { describe, expect, it, vi } from 'vitest';
import { CableCutService } from './cable-cut.service.js';

describe('consulta de marcas de corte', () => {
  it('consulta solo mangas de empalme activas y conexiones directas vigentes', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      cableRouteNode: { findMany: vi.fn().mockResolvedValue([{ id: 'cut', cableId: 'a', nodeId: 'b', latitude: 0, longitude: .001 }]) },
      cable: { findMany: vi.fn().mockResolvedValue([{ id: 'a', code: 'A', fiberCount: 1 }, { id: 'b', code: 'B', fiberCount: 1 }]) },
      cableConnection: { findMany: vi.fn().mockResolvedValue([{ cableId: 'a', elementId: 'm' }, { cableId: 'b', elementId: 'm' }]) },
      fiber: { findMany: vi.fn().mockResolvedValue([{ id: 'a1', cableId: 'a' }, { id: 'b1', cableId: 'b' }]) },
      box: { findMany: vi.fn().mockResolvedValue([{ id: 'm', latitude: 0, longitude: .001 }]) },
      opticalConnection: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new CableCutService(prisma as never);
    await expect(service.pendingMarkers()).resolves.toMatchObject([{ id: 'cut', existingMangaId: 'm' }]);
    expect(prisma.box.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ deletedAt: null, type: 'MANGA', mangaType: 'EMPALME', status: 'ACTIVE' }) }));
    expect(prisma.opticalConnection.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ deletedAt: null, status: 'ACTIVE', connectionType: 'DIRECT' }) }));
  });
  it('no consulta cables ni empalmes si no hay cortes registrados', async () => {
    const prisma = { $queryRaw: vi.fn().mockResolvedValue([]), cableRouteNode: { findMany: vi.fn().mockResolvedValue([]) } };
    await expect(new CableCutService(prisma as never).pendingMarkers()).resolves.toEqual([]);
  });
  it('incluye un corte histórico identificable sin crear registros al consultar', async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ leftId: 'a', rightId: 'b', latitude: 0, longitude: .001 }]),
      cableRouteNode: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn() },
      cable: { findMany: vi.fn().mockResolvedValue([{ id: 'a', code: 'A', fiberCount: 1 }, { id: 'b', code: 'A-2', fiberCount: 1 }]) },
      cableConnection: { findMany: vi.fn().mockResolvedValue([]) },
      fiber: { findMany: vi.fn().mockResolvedValue([{ id: 'a1', cableId: 'a' }, { id: 'b1', cableId: 'b' }]) },
    };
    await expect(new CableCutService(prisma as never).pendingMarkers()).resolves.toMatchObject([{ cableId: 'a', otherCableId: 'b', inferred: true }]);
    expect(prisma.cableRouteNode.create).not.toHaveBeenCalled();
  });
  it('registra el corte histórico al gestionarlo, después de volver a validar la coincidencia', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ leftId: 'a', rightId: 'b', latitude: 0, longitude: .001 }]),
      cableRouteNode: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({ id: 'saved' }) },
    };
    const prisma = { $transaction: vi.fn().mockImplementation(fn => fn(tx)) };
    await expect(new CableCutService(prisma as never).confirmHistorical({ leftCableId: 'a', rightCableId: 'b' })).resolves.toEqual({ id: 'saved' });
    expect(tx.cableRouteNode.create).toHaveBeenCalledWith({ data: { cableId: 'a', nodeId: 'b', nodeType: 'CUT_MARKER', sequence: 0, latitude: 0, longitude: .001 } });
  });
  it('reutiliza una marca que ya se registró sin crear otra', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]), cableRouteNode: { findFirst: vi.fn().mockResolvedValue({ id: 'saved' }), create: vi.fn() } };
    const prisma = { $transaction: vi.fn().mockImplementation(fn => fn(tx)) };
    await expect(new CableCutService(prisma as never).confirmHistorical({ leftCableId: 'a', rightCableId: 'b' })).resolves.toEqual({ id: 'saved' });
    expect(tx.cableRouteNode.create).not.toHaveBeenCalled();
  });
  it('no registra un corte si aparece más de un tramo candidato', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ leftId: 'a', rightId: 'b', latitude: 0, longitude: .001 }, { leftId: 'a', rightId: 'c', latitude: 0, longitude: .001 }]),
      cableRouteNode: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), create: vi.fn() },
    };
    const prisma = { $transaction: vi.fn().mockImplementation(fn => fn(tx)) };
    await expect(new CableCutService(prisma as never).confirmHistorical({ leftCableId: 'a', rightCableId: 'b' })).rejects.toThrow('seguridad');
    expect(tx.cableRouteNode.create).not.toHaveBeenCalled();
  });
});
