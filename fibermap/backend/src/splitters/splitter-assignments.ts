import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

// Las asignaciones del inspector son segmentos, no fusiones, y no actualizan status del puerto.
export async function assertNoAssignedSplitterPorts(db: Prisma.TransactionClient, boxId: string | null, portIds: string[], checkConnections = false) {
  if (!portIds.length) return;
  const terms = await db.opticalTermination.findMany({ where: { ...(boxId ? { boxId } : {}), entityType: { in: ['SPLITTER_INPUT', 'SPLITTER_OUTPUT'] }, entityId: { in: portIds } }, select: { id: true } });
  if (!terms.length) return;
  const ids = terms.map((term) => term.id);
  const assigned = await db.fiberSegment.findFirst({ where: { status: 'ACTIVE', OR: [{ startTerminationId: { in: ids } }, { endTerminationId: { in: ids } }] }, select: { id: true } });
  if (assigned) throw new ConflictException('El splitter tiene hilos asignados desde el inspector. Retira esas asignaciones antes de modificarlo.');
  if (checkConnections) {
    const connection = await db.opticalConnection.findFirst({ where: { deletedAt: null, OR: [{ sourceTerminationId: { in: ids } }, { targetTerminationId: { in: ids } }] }, select: { id: true } });
    if (connection) throw new ConflictException('El splitter tiene conexiones activas. Retíralas antes de reducir su relación.');
  }
}
