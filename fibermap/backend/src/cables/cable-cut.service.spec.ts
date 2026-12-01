import { describe, expect, it, vi } from 'vitest';
import { CableCutService } from './cable-cut.service.js';
import { Prisma } from '@prisma/client';

function setup() {
  const start = { id: 'a', code: 'A', name: 'A', latitude: 0, longitude: 0 };
  const end = { id: 'b', code: 'B', name: 'B', latitude: 0, longitude: 0.002 };
  const fiber = { id: 'f', number: 1, numberInTube: 1, color: 'blue', label: null, status: 'FREE', attenuationDbPerKm: null, description: null };
  const cable = { id: 'c', code: 'C', projectId: 'p', deletedAt: null, technicalLengthMeters: null, name: null, type: 'DISTRIBUTION', manufacturerId: null, model: null, fiberCount: 1, tubeCount: 1, fibersPerTube: 1, installationType: null, status: 'ACTIVE', endNodeType: 'ODF', endNodeId: 'b', description: null, color: '#ff0000', tubes: [{ id: 't', number: 1, color: 'blue', label: null, fiberCapacity: 1, status: 'ACTIVE', fibers: [fiber] }] };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ geojson: JSON.stringify({ type: 'LineString', coordinates: [[0, 0], [0.001, 0], [0.002, 0]] }) }]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    cable: { findUnique: vi.fn().mockImplementation(({ where }) => Promise.resolve(where.id ? cable : null)), create: vi.fn().mockResolvedValue({ id: 'new' }), update: vi.fn().mockResolvedValue({}) },
    cableSlack: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn().mockResolvedValue({}), create: vi.fn().mockResolvedValue({}) }, cableRouteNode: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}) },
    fiberReservation: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({}) }, fiberSegment: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn().mockResolvedValue({}) },
    opticalConnection: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn().mockResolvedValue({}) }, opticalTermination: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn().mockResolvedValue({}) },
    fiber: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'new-fiber' }) },
    fiberTube: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'new-tube' }) },
    cableConnection: { findMany: vi.fn().mockResolvedValue([{ id: 'first', elementType: 'ODF', elementId: 'a', sequence: 0 }, { id: 'last', elementType: 'ODF', elementId: 'b', sequence: 1 }]), update: vi.fn().mockResolvedValue({}), create: vi.fn().mockResolvedValue({}) },
    box: { findMany: vi.fn().mockResolvedValue([]) }, pole: { findMany: vi.fn().mockResolvedValue([]) }, odf: { findMany: vi.fn().mockResolvedValue([start, end]) },
  };
  const prisma = { $transaction: vi.fn().mockImplementation(fn => fn(tx)) };
  return { tx, prisma, service: new CableCutService(prisma as never) };
}

describe('división de cable', () => {
  it('mantiene los dispositivos de cada lado y copia el inventario al tramo nuevo', async () => {
    const { tx, prisma, service } = setup();
    await expect(service.split('c', { latitude: 0, longitude: 0.001 })).resolves.toMatchObject({ originalCableId: 'c', newCableId: 'new', newCableCode: 'C-2' });
    expect(tx.cableConnection.update).toHaveBeenCalledWith({ where: { id: 'first' }, data: { sequence: 0, role: 'START' } });
    expect(tx.cableConnection.update).toHaveBeenCalledWith({ where: { id: 'last' }, data: { cableId: 'new', sequence: 0, role: 'END' } });
    expect(tx.fiber.create.mock.calls[0][0].data).toMatchObject({ cableId: 'new', tubeId: 'new-tube', number: 1, color: 'blue' });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(tx.cableRouteNode.create).toHaveBeenCalledWith({ data: { cableId: 'c', nodeType: 'CUT_MARKER', nodeId: 'new', sequence: 0, latitude: 0, longitude: .001 } });
    expect(prisma.$transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: 'Serializable' });
  });
  it('traslada la referencia de un corte anterior al tramo que conserva su punto', async () => {
    const { tx, service } = setup();
    tx.cableRouteNode.findMany.mockResolvedValue([{ id: 'old-cut', nodeType: 'CUT_MARKER', cableId: 'other', nodeId: 'c', latitude: 0, longitude: .0018 }]);
    await service.split('c', { latitude: 0, longitude: .001 });
    expect(tx.cableRouteNode.update).toHaveBeenCalledWith({ where: { id: 'old-cut' }, data: { nodeId: 'new' } });
  });
  it('impide duplicar un corte exactamente en el mismo punto', async () => {
    const { tx, service } = setup();
    tx.cableRouteNode.findMany.mockResolvedValue([{ id: 'old-cut', nodeType: 'CUT_MARKER', cableId: 'c', nodeId: 'other', latitude: 0, longitude: .001 }]);
    await expect(service.split('c', { latitude: 0, longitude: .001 })).rejects.toThrow('Ya hay un corte');
    expect(tx.cable.create).not.toHaveBeenCalled();
  });
  it('conserva una reserva activa del hilo en los dos tramos', async () => {
    const { tx, service } = setup();
    const reservation = { fiberId: 'f', projectId: 'p', reason: 'cliente', reservedFor: 'C', startsAt: null, expiresAt: null, status: 'ACTIVE', createdBy: 'u', createdAt: new Date('2025-01-01') };
    tx.fiberReservation.findMany.mockResolvedValue([reservation]);
    await service.split('c', { latitude: 0, longitude: .001 });
    expect(tx.fiberReservation.findMany).toHaveBeenCalledWith({ where: { fiberId: { in: ['f'] }, status: 'ACTIVE' } });
    expect(tx.fiberReservation.create).toHaveBeenCalledWith({ data: { ...reservation, fiberId: 'new-fiber' } });
  });
  it('reasigna los enlaces y terminaciones ópticas ubicados después del corte', async () => {
    const { tx, service } = setup();
    const source = { id: 'fiber-term', boxId: null, odfId: 'b', entityType: 'FIBER', entityId: 'f' };
    const target = { id: 'port-term', boxId: null, odfId: 'b', entityType: 'ODF_PORT', entityId: 'port' };
    tx.opticalTermination.findMany.mockResolvedValue([source]);
    tx.opticalConnection.findMany.mockResolvedValue([{ id: 'link', sourceFiberId: 'f', targetFiberId: 'f', sourceTermination: source, targetTermination: target }]);
    await service.split('c', { latitude: 0, longitude: .001 });
    expect(tx.opticalTermination.update).toHaveBeenCalledWith({ where: { id: 'fiber-term' }, data: { entityId: 'new-fiber' } });
    expect(tx.opticalConnection.update).toHaveBeenCalledWith({ where: { id: 'link' }, data: { sourceFiberId: 'new-fiber', targetFiberId: 'new-fiber', version: { increment: 1 } } });
  });
  it('no modifica el cable si una conexión atraviesa el corte', async () => {
    const { tx, service } = setup();
    const source = { id: 'ta', boxId: null, odfId: 'a', entityType: 'FIBER', entityId: 'f' };
    const target = { id: 'tb', boxId: null, odfId: 'b', entityType: 'FIBER', entityId: 'f' };
    tx.opticalConnection.findMany.mockResolvedValue([{ id: 'link', sourceFiberId: 'f', targetFiberId: 'f', sourceTermination: source, targetTermination: target }]);
    await expect(service.split('c', { latitude: 0, longitude: .001 })).rejects.toThrow('atraviesa');
    expect(tx.cable.create).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
  it('reparte una reserva en el corte y mueve al tramo nuevo la reserva posterior', async () => {
    const { tx, service } = setup();
    tx.cableSlack.findMany.mockResolvedValue([
      { id: 'middle', cableId: 'c', locationType: 'POLE', locationId: 'p1', meters: new Prisma.Decimal('20.1'), notes: 'nota' },
      { id: 'after', cableId: 'c', locationType: 'POLE', locationId: 'p2', meters: new Prisma.Decimal('3'), notes: null },
      { id: 'before', cableId: 'c', locationType: 'POLE', locationId: 'p3', meters: new Prisma.Decimal('4'), notes: null },
    ]);
    tx.pole.findMany.mockResolvedValue([{ id: 'p1', code: 'P1', latitude: 0, longitude: .001 }, { id: 'p2', code: 'P2', latitude: 0, longitude: .0015 }, { id: 'p3', code: 'P3', latitude: 0, longitude: .0005 }]);
    await service.split('c', { latitude: 0, longitude: .001, slackAllocations: [{ slackId: 'middle', leftMeters: '8.05', expectedMeters: '20.1' }] });
    expect(tx.cableSlack.update).toHaveBeenCalledWith({ where: { id: 'middle' }, data: { meters: new Prisma.Decimal('8.05') } });
    expect(tx.cableSlack.create).toHaveBeenCalledWith({ data: { cableId: 'new', locationType: 'POLE', locationId: 'p1', meters: new Prisma.Decimal('12.05'), notes: 'nota' } });
    expect(tx.cableSlack.update).toHaveBeenCalledWith({ where: { id: 'after' }, data: { cableId: 'new' } });
    expect(tx.cableSlack.update).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'before' } }));
  });
  it('exige un reparto válido antes de crear el nuevo cable', async () => {
    const { tx, service } = setup();
    tx.cableSlack.findMany.mockResolvedValue([{ id: 'middle', cableId: 'c', locationType: 'POLE', locationId: 'p1', meters: new Prisma.Decimal('20'), notes: null }]);
    tx.pole.findMany.mockResolvedValue([{ id: 'p1', code: 'P1', latitude: 0, longitude: .001 }]);
    for (const allocation of [undefined, [{ slackId: 'middle', leftMeters: '21', expectedMeters: '20' }], [{ slackId: 'wrong', leftMeters: '5', expectedMeters: '20' }], [{ slackId: 'middle', leftMeters: '5', expectedMeters: '19' }]]) {
      await expect(service.split('c', { latitude: 0, longitude: .001, slackAllocations: allocation })).rejects.toThrow();
    }
    expect(tx.cable.create).not.toHaveBeenCalled();
  });
  it('reparte una reserva de una manga donde se realiza el corte y conserva la manga en ambos tramos', async () => {
    const { tx, service } = setup();
    const manga = { id: 'm', type: 'MANGA', code: 'M', name: 'M', latitude: .000013, longitude: .001 };
    tx.cableConnection.findMany.mockResolvedValue([
      { id: 'first', elementType: 'ODF', elementId: 'a', sequence: 0 },
      { id: 'middle', elementType: 'MANGA', elementId: 'm', sequence: 1, connectionType: 'SPLICE', fiberFrom: 1, fiberTo: 1, lossDb: null, notes: null },
      { id: 'last', elementType: 'ODF', elementId: 'b', sequence: 2 },
    ]);
    tx.box.findMany.mockImplementation(({ where }) => Promise.resolve(where.id.in.includes('m') ? [manga] : []));
    tx.cableSlack.findMany.mockResolvedValue([{ id: 'box-reserve', cableId: 'c', locationType: 'BOX', locationId: 'm', meters: new Prisma.Decimal('20'), notes: null }]);
    await service.split('c', { latitude: .000013, longitude: .001, deviceId: 'm', deviceType: 'MANGA', slackAllocations: [{ slackId: 'box-reserve', leftMeters: '8', expectedMeters: '20' }] });
    expect(tx.cableConnection.update).toHaveBeenCalledWith({ where: { id: 'middle' }, data: { sequence: 1, role: 'END' } });
    expect(tx.cableConnection.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cableId: 'new', elementId: 'm', role: 'START' }) }));
    expect(tx.cableSlack.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cableId: 'new', locationId: 'm', meters: new Prisma.Decimal(12) }) }));
  });
  it('permite dejar toda la reserva en cualquiera de los dos tramos', async () => {
    for (const meters of ['0', '20']) {
      const { tx, service } = setup();
      tx.cableSlack.findMany.mockResolvedValue([{ id: 'middle', cableId: 'c', locationType: 'POLE', locationId: 'p1', meters: new Prisma.Decimal(20), notes: null }]);
      tx.pole.findMany.mockResolvedValue([{ id: 'p1', code: 'P1', latitude: 0, longitude: .001 }]);
      await service.split('c', { latitude: 0, longitude: .001, slackAllocations: [{ slackId: 'middle', leftMeters: meters, expectedMeters: '20' }] });
      expect(tx.cableSlack.create).not.toHaveBeenCalled();
      if (meters === '0') expect(tx.cableSlack.update).toHaveBeenCalledWith({ where: { id: 'middle' }, data: { cableId: 'new' } });
      else expect(tx.cableSlack.update).not.toHaveBeenCalled();
    }
  });
  it('permite cortar reserva en el extremo y asigna metros al tramo sin recorrido geográfico', async () => {
    for (const [longitude, leftMeters] of [[0, '4'], [.002, '16']] as const) {
      const { tx, service } = setup();
      tx.cableSlack.findMany.mockResolvedValue([{ id: 'edge', cableId: 'c', locationType: 'POLE', locationId: 'p', meters: new Prisma.Decimal(20), notes: null }]);
      tx.pole.findMany.mockResolvedValue([{ id: 'p', code: 'P', latitude: 0, longitude }]);
      await service.split('c', { latitude: 0, longitude, slackAllocations: [{ slackId: 'edge', leftMeters, expectedMeters: '20' }] });
      expect(tx.cableSlack.create).toHaveBeenCalledOnce();
      expect(tx.cableConnection.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cableId: 'new', elementId: longitude === 0 ? 'a' : 'b', role: 'START' }) }));
    }
  });
  it('no crea un tramo de longitud cero sin reserva asignada en un extremo', async () => {
    const { tx, service } = setup();
    tx.cableSlack.findMany.mockResolvedValue([{ id: 'edge', cableId: 'c', locationType: 'POLE', locationId: 'p', meters: new Prisma.Decimal(20), notes: null }]);
    tx.pole.findMany.mockResolvedValue([{ id: 'p', code: 'P', latitude: 0, longitude: 0 }]);
    await expect(service.split('c', { latitude: 0, longitude: 0, slackAllocations: [{ slackId: 'edge', leftMeters: '0', expectedMeters: '20' }] })).rejects.toThrow('Asigna metros');
    expect(tx.cable.create).not.toHaveBeenCalled();
  });
  it('mantiene el dispositivo en los dos tramos cuando el corte se hace sobre él', async () => {
    const { tx, service } = setup();
    tx.odf.findMany.mockResolvedValue([{ id: 'a', code: 'A', name: 'A', latitude: 0, longitude: 0.001 }, { id: 'b', code: 'B', name: 'B', latitude: 0, longitude: 0.002 }]);
    await service.split('c', { latitude: 0, longitude: 0.001 });
    expect(tx.cableConnection.update).toHaveBeenCalledWith({ where: { id: 'first' }, data: { sequence: 0, role: 'END' } });
    expect(tx.cableConnection.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cableId: 'new', elementId: 'a', role: 'START' }) }));
  });
});
