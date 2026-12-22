import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { EditRequestsService } from './edit-requests.service.js';

const account = (...names: string[]) => ({ status: 'ACTIVE', roles: names.map(name => ({ name })) });
const pending = { id: 'solicitud', requesterId: 'lector', status: 'PENDING' };

function setup() {
  const user = {
    findUnique: vi.fn().mockResolvedValue(account('VIEWER')),
    update: vi.fn(),
  };
  const editRequest = {
    findMany: vi.fn().mockResolvedValue([pending]),
    findFirst: vi.fn().mockResolvedValue(null),
    findUnique: vi.fn().mockResolvedValue(pending),
    create: vi.fn().mockResolvedValue(pending),
    update: vi.fn(),
  };
  const db = { user, editRequest };
  const $transaction = vi.fn(async (run: (tx: typeof db) => Promise<unknown>) => run(db));
  const service = new EditRequestsService({ ...db, $transaction } as never);
  return { service, user, editRequest, $transaction };
}

describe('Historial y solicitudes de edición', () => {
  it.each([
    { role: 'VIEWER', canReview: false, canEdit: false, canRequest: true },
    { role: 'OPERATOR', canReview: false, canEdit: true, canRequest: false },
    { role: 'ADMIN', canReview: true, canEdit: true, canRequest: false },
  ])('devuelve los permisos de $role y filtra el historial salvo para el administrador', async ({ role, ...permissions }) => {
    const { service, user, editRequest } = setup();
    user.findUnique.mockResolvedValue(account(role));
    await expect(service.list('lector')).resolves.toEqual({ ...permissions, requests: [pending] });
    expect(editRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: permissions.canReview ? {} : { requesterId: 'lector' },
      orderBy: { createdAt: 'desc' },
    }));
  });

  it('permite al visualizador solicitar edición sin adquirir permisos al enviar', async () => {
    const { service, user, editRequest, $transaction } = setup();
    await expect(service.create('lector', 'Actualizar la red')).resolves.toEqual(pending);
    expect($transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(editRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { requesterId: 'lector', status: 'PENDING' },
    }));
    expect(editRequest.create).toHaveBeenCalledWith(expect.objectContaining({
      data: { requesterId: 'lector', reason: 'Actualizar la red' },
    }));
    expect(user.update).not.toHaveBeenCalled();
  });

  it.each([
    { caso: 'cuenta inactiva', usuario: { ...account('VIEWER'), status: 'INACTIVE' } },
    { caso: 'cuenta inexistente', usuario: null },
    { caso: 'sin rol', usuario: account() },
    { caso: 'operador', usuario: account('OPERATOR') },
    { caso: 'visualizador con edición', usuario: account('VIEWER', 'ADMIN') },
  ])('rechaza la petición de una persona sin derecho a solicitarla ($caso)', async ({ usuario }) => {
    const { service, user, editRequest } = setup();
    user.findUnique.mockResolvedValue(usuario);
    await expect(service.create('lector', 'Motivo')).rejects.toBeInstanceOf(ForbiddenException);
    expect(editRequest.create).not.toHaveBeenCalled();
  });

  it('no crea una segunda petición pendiente para el mismo usuario', async () => {
    const { service, editRequest } = setup();
    editRequest.findFirst.mockResolvedValue(pending);
    await expect(service.create('lector', 'Otro motivo')).rejects.toBeInstanceOf(ConflictException);
    expect(editRequest.create).not.toHaveBeenCalled();
  });

  it('informa un conflicto cuando dos envíos simultáneos compiten en la transacción', async () => {
    const { service, $transaction } = setup();
    $transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Conflicto', {
      code: 'P2034', clientVersion: 'test',
    }));
    await expect(service.create('lector', 'Motivo')).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('Resolución de las peticiones de edición', () => {
  it('al aprobar, cambia solo el rol de lectura del solicitante y registra quién resolvió la petición', async () => {
    const { service, user, editRequest } = setup();
    user.findUnique.mockResolvedValueOnce(account('ADMIN'));
    await service.review('admin', pending.id, { status: 'APPROVED', response: 'Autorizado' });
    expect(user.update).toHaveBeenCalledWith({
      where: { id: 'lector' },
      data: { roles: { disconnect: { name: 'VIEWER' }, connect: { name: 'OPERATOR' } } },
    });
    expect(editRequest.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: pending.id, status: 'PENDING' },
      data: { reviewerId: 'admin', status: 'APPROVED', reviewedAt: expect.any(Date), response: 'Autorizado' },
    }));
  });

  it('permite rechazar sin comentarios y conserva los roles actuales', async () => {
    const { service, user, editRequest } = setup();
    user.findUnique.mockResolvedValueOnce(account('ADMIN'));
    await service.review('admin', pending.id, { status: 'REJECTED' });
    expect(user.update).not.toHaveBeenCalled();
    expect(editRequest.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: pending.id, status: 'PENDING' },
      data: { reviewerId: 'admin', status: 'REJECTED', reviewedAt: expect.any(Date), response: null },
    }));
  });

  it.each([
    { caso: 'sin permiso de revisión', reviewer: 'OPERATOR', request: pending, error: ForbiddenException },
    { caso: 'petición propia', request: { ...pending, requesterId: 'admin' }, error: ForbiddenException },
    { caso: 'petición inexistente', request: null, error: NotFoundException },
    { caso: 'petición resuelta', request: { ...pending, status: 'REJECTED' }, error: ConflictException },
    { caso: 'solicitante con edición', requester: 'OPERATOR', request: pending, error: ConflictException },
  ])('no altera la solicitud ni los roles en caso de $caso', async ({ reviewer, request, requester, error }) => {
    const { service, user, editRequest } = setup();
    user.findUnique.mockResolvedValueOnce(account(reviewer ?? 'ADMIN')).mockResolvedValue(account(requester ?? 'VIEWER'));
    editRequest.findUnique.mockResolvedValue(request);
    await expect(service.review('admin', pending.id, { status: 'APPROVED' })).rejects.toBeInstanceOf(error);
    expect(user.update).not.toHaveBeenCalled();
    expect(editRequest.update).not.toHaveBeenCalled();
  });
});
