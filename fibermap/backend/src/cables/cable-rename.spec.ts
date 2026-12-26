import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CablesController } from './cables.controller.js';
import { CablesService } from './cables.service.js';
import { ConnectionsTableService } from './connections-table.service.js';

function setup() {
  const fiber = { id: 'hilo', number: 1, numberInTube: 1, color: 'BLUE', label: 'Servicio 1', status: 'USED' };
  const cable = {
    id: 'fibra', code: 'FIBRA-1', name: 'Troncal', projectId: 'proyecto', fiberCount: 2,
    tubes: [{ number: 1, color: 'BLUE', fibers: [fiber] }],
  };
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    cable: {
      findUnique: vi.fn().mockResolvedValue(cable),
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn(async ({ data }) => {
        cable.code = data.code;
        return cable;
      }),
    },
    cableConnection: {
      findMany: vi.fn(async ({ where }) => where.elementType
        ? [{ cable, role: 'END', fiberFrom: 1, fiberTo: 1 }] : []),
    },
    box: { findUnique: vi.fn().mockResolvedValue({ type: 'NAP' }) },
    splitter: { findMany: vi.fn().mockResolvedValue([]) },
    boxPort: { findMany: vi.fn().mockResolvedValue([{ id: 'puerto', number: 1, type: 'DROP' }]) },
    opticalTermination: { findMany: vi.fn().mockResolvedValue([]) },
    opticalConnection: {
      findMany: vi.fn(async ({ where }) => where.sourceTermination.boxId ? [{
        id: 'enlace',
        sourceTermination: { entityType: 'FIBER', entityId: fiber.id },
        targetTermination: { entityType: 'BOX_PORT', entityId: 'puerto' },
        targetFiber: { ...fiber, cable: { cableId: cable.id, cable } },
      }] : []),
    },
  };
  return {
    prisma,
    cables: new CablesService(prisma as never, {} as never, {} as never),
    tables: new ConnectionsTableService(prisma as never),
  };
}

describe('nombre de la fibra en dispositivos', () => {
  it.each(['update', 'remove'] as const)('limita %s a administradores o permisos vigentes', async method => {
    const guard = new RolesGuard(new Reflector(), { editRequest: { findFirst: vi.fn().mockResolvedValue(null) } } as never);
    const canEdit = (role: string) => guard.canActivate({
      getHandler: () => CablesController.prototype[method],
      getClass: () => CablesController,
      switchToHttp: () => ({ getRequest: () => ({ method: method === 'remove' ? 'DELETE' : 'PATCH', user: { id: 'u', roles: [role] } }) }),
    } as never);
    await expect(canEdit('ADMIN')).resolves.toBe(true);
    await expect(canEdit('OPERATOR')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(canEdit('VIEWER')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each(['MANGA', 'NAP', 'ODF'] as const)('actualiza el nombre en %s sin cambiar hilos ni puertos', async kind => {
    const { prisma, cables, tables } = setup();
    prisma.box.findUnique.mockResolvedValue({ type: kind });
    const before = await tables.build(kind, 'elemento');
    const updated = await cables.update(before.cables[0].cableId, { code: '  Distribución sur  ' });
    expect(updated).toMatchObject({ id: 'fibra', code: 'Distribución sur', name: 'Troncal' });
    expect(prisma.cable.update).toHaveBeenCalledWith({
      where: { id: 'fibra' }, data: { code: 'Distribución sur', version: { increment: 1 } },
    });
    const after = await tables.build(kind, 'elemento');
    expect(after.cables).toEqual([{ ...before.cables[0], code: updated.code }]);
    expect(after.terminals[0].fibers).toEqual([{ ...before.terminals[0].fibers[0], cableCode: updated.code }]);
  });

  it('rechaza nombres vacíos y duplicados en el mismo proyecto sin escribir cambios', async () => {
    const { prisma, cables } = setup();
    await expect(cables.update('fibra', { code: '  ' })).rejects.toBeInstanceOf(BadRequestException);
    prisma.cable.findFirst.mockResolvedValue({ id: 'otra' });
    await expect(cables.update('fibra', { code: '  FIBRA-2 ' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.cable.findFirst).toHaveBeenCalledWith({
      where: { code: 'FIBRA-2', projectId: 'proyecto', id: { not: 'fibra' } },
    });
    expect(prisma.cable.update).not.toHaveBeenCalled();
  });
});
