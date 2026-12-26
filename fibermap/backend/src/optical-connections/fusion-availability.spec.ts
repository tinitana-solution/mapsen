import { describe, expect, it } from 'vitest';
import { fiberSideUnavailable } from '../../../frontend/src/lib/fusionAvailability.js';
import type { BoardFiber, BoardTerminal } from '../../../frontend/src/components/FiberContinuityBoard.js';

const fiber: BoardFiber = { id: 'f', number: 1, color: 'BLUE', status: 'ACTIVE', service: null, links: ['Splitter'] };
const port = (key: string): BoardTerminal => ({ key, group: 'S', label: key, status: 'USED', connectionIds: ['c'], fibers: [{ fiberId: 'f', cableId: 'c', cableCode: 'F', number: 1, color: 'BLUE' }] });

describe('disponibilidad por lado en sangrado', () => {
  it('deja libre el lado de salida cuando la entrada alimenta un splitter', () => {
    const terminals = [port('SPLITTER_INPUT:p')];
    expect(fiberSideUnavailable(fiber, 'IN', 'PASS', [], terminals)).toBe(true);
    expect(fiberSideUnavailable(fiber, 'OUT', 'PASS', [], terminals)).toBe(false);
  });
  it('deja libre el lado de entrada cuando la salida llega a un splitter', () => {
    const terminals = [port('SPLITTER_OUTPUT:p')];
    expect(fiberSideUnavailable(fiber, 'IN', 'PASS', [], terminals)).toBe(false);
    expect(fiberSideUnavailable(fiber, 'OUT', 'PASS', [], terminals)).toBe(true);
  });
  it('considera los dos lados ocupados cuando el hilo está en ambos', () => {
    const terminals = [port('SPLITTER_INPUT:a'), port('SPLITTER_OUTPUT:b')];
    expect(fiberSideUnavailable(fiber, 'IN', 'PASS', [], terminals)).toBe(true);
    expect(fiberSideUnavailable(fiber, 'OUT', 'PASS', [], terminals)).toBe(true);
  });
  it('respeta el lado ocupado por una fusión directa', () => {
    const mappings = [{ id: 'm', inputFiberId: 'f', outputFiberId: 'otro' }];
    expect(fiberSideUnavailable({ ...fiber, links: [] }, 'IN', 'PASS', mappings, [])).toBe(true);
    expect(fiberSideUnavailable({ ...fiber, links: [] }, 'OUT', 'PASS', mappings, [])).toBe(false);
  });
  it('conserva las restricciones cuando el lado o el puerto no son distinguibles', () => {
    expect(fiberSideUnavailable(fiber, 'OUT', 'END', [], [port('SPLITTER_INPUT:p')])).toBe(true);
    expect(fiberSideUnavailable(fiber, 'OUT', 'PASS', [], [port('BOX_PORT:p')])).toBe(true);
    expect(fiberSideUnavailable(fiber, 'OUT', 'PASS', [], [])).toBe(true);
  });
});
