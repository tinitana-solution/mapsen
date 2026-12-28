import { describe, expect, it, vi } from 'vitest';
import { PoleSlacksService } from './pole-slacks.service.js';

function setup() {
  const prisma = {
    pole: { findFirst: vi.fn().mockResolvedValue({ id: 'p', projectId: 'project', latitude: 1, longitude: 2 }), findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'c', code: 'C' }]),
    cableSlack: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({ id: 's', cableId: 'c' }),
      create: vi.fn().mockImplementation(({ data }) => data),
      update: vi.fn().mockImplementation(({ data }) => data),
      delete: vi.fn().mockResolvedValue({ id: 's' }),
    },
  };
  return { prisma, service: new PoleSlacksService(prisma as never) };
}

describe('reservas de cable en postes', () => {
  it('guarda la reserva de un cable que pasa por el poste', async () => {
    const { service, prisma } = setup();
    await expect(service.create('p', { cableId: 'c', meters: 12.5 })).resolves.toMatchObject({ locationType: 'POLE', locationId: 'p', cableId: 'c', meters: 12.5 });
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
  });
  it('rechaza cables no elegibles y metros inválidos', async () => {
    const { service, prisma } = setup();
    await expect(service.create('p', { cableId: 'other', meters: 1 })).rejects.toThrow();
    for (const meters of [0, -1, NaN, Infinity]) await expect(service.create('p', { cableId: 'c', meters })).rejects.toThrow();
    expect(prisma.cableSlack.create).not.toHaveBeenCalled();
  });
  it('limita las modificaciones a la reserva y poste indicados', async () => {
    const { service, prisma } = setup();
    await service.update('p', 's', { meters: 4 });
    expect(prisma.cableSlack.findFirst).toHaveBeenCalledWith({ where: { id: 's', locationType: 'POLE', locationId: 'p' } });
    prisma.cableSlack.findFirst.mockResolvedValue(null);
    await expect(service.remove('p', 's')).rejects.toThrow();
    expect(prisma.cableSlack.delete).not.toHaveBeenCalled();
  });
  it('permite eliminar una reserva antigua pero rechaza editarla si la fibra ya no pasa', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.cableSlack.findMany.mockResolvedValue([{ id: 's', cableId: 'c', meters: 5 }] as never);
    expect((await service.list('p')).reservations[0]).toMatchObject({ available: false, cableCode: 'Cable no disponible' });
    await expect(service.update('p', 's', { meters: 3 })).rejects.toThrow('ya no pasa');
    expect(prisma.cableSlack.update).not.toHaveBeenCalled();
    await service.remove('p', 's');
    expect(prisma.cableSlack.delete).toHaveBeenCalledOnce();
  });
  it('rechaza postes inexistentes', async () => {
    const { service, prisma } = setup();
    prisma.pole.findFirst.mockResolvedValue(null);
    await expect(service.list('p')).rejects.toThrow();
  });
});
