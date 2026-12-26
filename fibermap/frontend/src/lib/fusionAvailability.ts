import type { BoardFiber, BoardFiberMapping, BoardTerminal } from '../components/FiberContinuityBoard';

// Los cables de paso presentan un extremo independiente a cada lado de la manga.
export function fiberSideUnavailable(fiber: BoardFiber, side: 'IN' | 'OUT', role: string, mappings: BoardFiberMapping[], terminals: BoardTerminal[]) {
  if (mappings.some((mapping) => (side === 'IN' ? mapping.inputFiberId : mapping.outputFiberId) === fiber.id)) return true;
  const linked = terminals.filter((terminal) => terminal.fibers.some((item) => item.fiberId === fiber.id));
  if (!linked.length) return Boolean(fiber.links?.length);
  if (role !== 'PASS') return true;
  return linked.some((terminal) => {
    if (terminal.key.startsWith('SPLITTER_INPUT:')) return side === 'IN';
    if (terminal.key.startsWith('SPLITTER_OUTPUT:')) return side === 'OUT';
    return true;
  });
}
