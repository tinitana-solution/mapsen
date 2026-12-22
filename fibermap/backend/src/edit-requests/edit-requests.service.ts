import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ReviewEditRequestDto } from './edit-requests.controller.js';

const participants = {
  requester: { select: { name: true, email: true } },
  reviewer: { select: { name: true } },
  revokedBy: { select: { name: true } },
} as const;

async function access(db: Prisma.TransactionClient, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { status: true, roles: { select: { name: true } } },
  });
  if (user?.status !== 'ACTIVE') throw new ForbiddenException('La cuenta no está activa.');
  const roles = user.roles.map(role => role.name);
  const canReview = roles.includes('ADMIN');
  const canEdit = canReview;
  return { canReview, canEdit, canRequest: !canReview && (roles.includes('VIEWER') || roles.includes('OPERATOR')) };
}

@Injectable()
export class EditRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const permissions = await access(this.prisma, userId);
    const requests = await this.prisma.editRequest.findMany({
      where: permissions.canReview ? {} : { requesterId: userId },
      include: participants,
      orderBy: { createdAt: 'desc' },
    });
    const scopes = permissions.canReview ? [] : [...new Set(requests.filter(r => r.status === 'APPROVED' && !r.revokedAt && r.expiresAt && r.expiresAt > new Date()).flatMap(r => r.scopes))];
    return { ...permissions, canEdit: permissions.canReview || scopes.length > 0, scopes, requests };
  }

  // La lectura de pendientes y la escritura forman una sola operación, incluso si
  // dos pestañas envían a la vez o dos administradores revisan la misma petición.
  private async transact<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.prisma.$transaction(run, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('La petición cambió mientras la procesabas. Actualiza la lista.');
      }
      throw error;
    }
  }

  create(userId: string, reason: string) {
    return this.transact(async tx => {
      if (!(await access(tx, userId)).canRequest) {
        throw new ForbiddenException('Solo un técnico o visualizador puede solicitar edición.');
      }
      const pending = await tx.editRequest.findFirst({
        where: { requesterId: userId, status: 'PENDING' },
        select: { id: true },
      });
      if (pending) throw new ConflictException('Ya tienes una petición pendiente.');
      return tx.editRequest.create({ data: { requesterId: userId, reason }, include: participants });
    });
  }

  review(reviewerId: string, id: string, dto: ReviewEditRequestDto) {
    return this.transact(async tx => {
      if (!(await access(tx, reviewerId)).canReview) {
        throw new ForbiddenException('Solo un administrador puede resolver peticiones.');
      }
      const request = await tx.editRequest.findUnique({ where: { id } });
      if (!request) throw new NotFoundException('Petición no encontrada.');
      if (request.requesterId === reviewerId) throw new ForbiddenException('No puedes resolver tu propia petición.');
      if (request.status !== 'PENDING') throw new ConflictException('La petición ya fue resuelta.');

      if (dto.status === 'APPROVED' && !(await access(tx, request.requesterId)).canRequest)
        throw new ConflictException('El solicitante ya no puede recibir permisos de edición.');
      return tx.editRequest.update({
        where: { id, status: 'PENDING' },
        data: { reviewerId, status: dto.status, reviewedAt: new Date(), response: dto.response || null,
          scopes: dto.status === 'APPROVED' ? dto.scopes : [], expiresAt: dto.status === 'APPROVED' ? new Date(Date.now() + dto.durationMinutes! * 60000) : null },
        include: participants,
      });
    });
  }

  revoke(reviewerId: string, id: string) {
    return this.transact(async tx => {
      if (!(await access(tx, reviewerId)).canReview) throw new ForbiddenException('Solo un administrador puede revocar permisos.');
      const request = await tx.editRequest.findUnique({ where: { id } });
      if (!request) throw new NotFoundException('Petición no encontrada.');
      const now = new Date();
      if (request.status !== 'APPROVED' || request.revokedAt || !request.expiresAt || request.expiresAt <= now || !request.scopes.length) {
        throw new ConflictException('El permiso ya no está vigente.');
      }
      const changed = await tx.editRequest.updateMany({
        where: { id, status: 'APPROVED', revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now, revokedById: reviewerId },
      });
      if (changed.count !== 1) throw new ConflictException('El permiso ya no está vigente.');
      return tx.editRequest.findUniqueOrThrow({ where: { id }, include: participants });
    });
  }
}
