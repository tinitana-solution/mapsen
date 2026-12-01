import { ConflictException } from '@nestjs/common';

interface Terminal { id: string; entityType: string; entityId: string; boxId: string | null; odfId: string | null }
interface Link { id: string; sourceFiberId: string | null; targetFiberId: string | null; sourceTermination: Terminal; targetTermination: Terminal }
interface Segment { id: string; fiberId: string; startTerminationId: string; endTerminationId: string }
type Side = 'LEFT' | 'RIGHT';

// Solo se reasigna lo que se puede ubicar a un lado. Una conexión que atraviesa el corte
// necesita extremos nuevos y no puede mantenerse intacta sin ocultar la interrupción.
export function planOpticalCut(input: {
  fiberIds: string[];
  leftDevices: string[];
  rightDevices: string[];
  sharedDevice?: string;
  fiberTerminations: Terminal[];
  links: Link[];
  segments: Segment[];
  segmentTerminations: Terminal[];
}) {
  const fibers = new Set(input.fiberIds);
  const left = new Set(input.leftDevices);
  const right = new Set(input.rightDevices);
  const position = (terminal: Terminal): Side => {
    if (!!terminal.boxId === !!terminal.odfId) throw new ConflictException('Una conexión óptica no tiene una ubicación única. No se modificó el cable.');
    const key = terminal.odfId ? `ODF:${terminal.odfId}` : `BOX:${terminal.boxId}`;
    if (key === input.sharedDevice) throw new ConflictException('Hay conexiones ópticas en el punto del corte; aún no se puede determinar a qué lado pertenecen. No se modificó el cable.');
    if (left.has(key) && !right.has(key)) return 'LEFT';
    if (right.has(key) && !left.has(key)) return 'RIGHT';
    throw new ConflictException('Una conexión óptica está fuera del trazado conocido. No se modificó el cable.');
  };
  const terminations = input.fiberTerminations.map(terminal => ({ id: terminal.id, fiberId: terminal.entityId, side: position(terminal) })).filter(item => item.side === 'RIGHT');
  const links = input.links.map(link => {
    const sourceSide = position(link.sourceTermination);
    const targetSide = position(link.targetTermination);
    if (sourceSide !== targetSide) throw new ConflictException('Una conexión óptica atraviesa el punto de corte; todavía no se puede trasladar sin interrumpirla correctamente. No se modificó el cable.');
    return { id: link.id, sourceFiberId: sourceSide === 'RIGHT' && link.sourceFiberId && fibers.has(link.sourceFiberId) ? link.sourceFiberId : null, targetFiberId: targetSide === 'RIGHT' && link.targetFiberId && fibers.has(link.targetFiberId) ? link.targetFiberId : null };
  }).filter(link => link.sourceFiberId || link.targetFiberId);
  const terminalById = new Map(input.segmentTerminations.map(terminal => [terminal.id, terminal]));
  const segments = input.segments.map(segment => {
    const start = terminalById.get(segment.startTerminationId), end = terminalById.get(segment.endTerminationId);
    if (!start || !end) throw new ConflictException('Un tramo óptico tiene extremos que no se encuentran. No se modificó el cable.');
    const startSide = position(start), endSide = position(end);
    if (startSide !== endSide) throw new ConflictException('Un tramo óptico atraviesa el punto de corte; todavía no se puede dividir de forma segura. No se modificó el cable.');
    return { id: segment.id, fiberId: segment.fiberId, side: startSide };
  }).filter(segment => segment.side === 'RIGHT');
  return { terminations, links, segments };
}
