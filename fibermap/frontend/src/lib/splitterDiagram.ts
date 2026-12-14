import type { BoardTerminal } from '../components/FiberContinuityBoard';

export interface DiagramPoint { x: number; y: number }
export interface SplitterFigure {
  id: string;
  title: string;
  ratio: string;
  input?: BoardTerminal;
  outputs: BoardTerminal[];
}

export function splitterFiguresFor(terminals: BoardTerminal[]): SplitterFigure[] {
  const byId = new Map<string, SplitterFigure>();
  for (const terminal of terminals) {
    const isInput = terminal.key.startsWith('SPLITTER_INPUT:');
    if (!isInput && !terminal.key.startsWith('SPLITTER_OUTPUT:')) continue;
    const splitter = terminal.splitter;
    const id = splitter?.id ?? terminal.group;
    const current: SplitterFigure = byId.get(id) ?? {
      id,
      title: splitter?.name || splitter?.code || terminal.group.replace(/^Splitter\s+/, ''),
      ratio: splitter?.ratio ?? terminal.group.match(/1:(?:8|16)/)?.[0] ?? '',
      outputs: [],
    };
    if (isInput) current.input = terminal;
    else current.outputs.push(terminal);
    byId.set(id, current);
  }
  for (const figure of byId.values()) {
    figure.outputs.sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true }));
  }
  return [...byId.values()];
}

// Un enlace hilo-puerto identifica su propia fusión. Los empalmes del editor
// antiguo solo llevan connectionIds y no siempre incluyen un hilo.
export function splitterLinkId(port?: BoardTerminal) {
  return port?.fibers[0]?.linkId ?? (port?.connectionIds.length === 1 ? port.connectionIds[0] : undefined);
}

export function splitterPortLabel(port: BoardTerminal) {
  const fiber = port.fibers[0];
  if (fiber) return `${port.label} · ${fiber.cableCode} · hilo ${fiber.number}`;
  if (port.peers?.length) return `${port.label} · ${port.peers.join(', ')}`;
  if (port.status === 'RESERVED') return `${port.label} · reservado`;
  return `${port.label} · ${port.status === 'FREE' && !port.connectionIds.length ? 'libre' : 'ocupado'}`;
}

export interface SplitterLine {
  id: string;
  connectionId: string;
  portKey: string;
  fiberKey: string;
  color: string;
  isInput: boolean;
  lane: number;
  label: string;
}

export function splitterLinesFor(
  figures: SplitterFigure[],
  inputs: ReadonlyMap<string, unknown>,
  outputs: ReadonlyMap<string, unknown>,
) {
  const lines: SplitterLine[] = [];
  for (const figure of figures) {
    for (const port of [figure.input, ...figure.outputs]) {
      const fiber = port?.fibers[0];
      const connectionId = splitterLinkId(port);
      if (!port || !fiber || !connectionId) continue;
      const isInput = port === figure.input;
      // Un cable de paso figura a los dos lados. Si el cable se trazó en
      // sentido inverso, el único extremo visible sigue siendo el correcto.
      const atLeft = inputs.has(fiber.fiberId);
      const atRight = outputs.has(fiber.fiberId);
      if (!atLeft && !atRight) continue;
      const side = atLeft && (isInput || !atRight) ? 'IN' : 'OUT';
      lines.push({
        id: `splitter-${port.key}-${connectionId}`,
        connectionId,
        portKey: port.key,
        fiberKey: `${side}:${fiber.fiberId}`,
        color: fiber.color,
        isInput,
        lane: 0,
        label: splitterPortLabel(port),
      });
    }
  }
  // Repartir las líneas entre el borde de los cables y el símbolo impide
  // que todas las salidas se tapen en el mismo tramo vertical.
  for (const side of ['IN:', 'OUT:']) {
    const group = lines.filter(line => line.fiberKey.startsWith(side));
    group.forEach((line, index) => {
      line.lane = (index + 1) / (group.length + 1);
    });
  }
  return lines;
}

export function splitterPath(line: SplitterLine, port: DiagramPoint, fiber: DiagramPoint) {
  const direction = fiber.x < port.x ? 1 : -1;
  const lane = direction === 1 ? line.lane : 1 - line.lane;
  // Las rutas superiores son las más largas y pasan por fuera de las inferiores.
  const bendX = fiber.x + direction * (23 + 57 * (1 - lane));
  const bendY = port.y + (line.isInput ? 24 : -(10 + 62 * lane));
  return `M ${port.x} ${port.y} V ${bendY} H ${bendX} V ${fiber.y} H ${fiber.x}`;
}

// Una salida comparte la entrada común con las demás. Elegir la entrada
// muestra todas las ramas. Elegir una salida aísla su propia ruta.
export function splitterSelection(figures: SplitterFigure[], portKey: string | null) {
  if (!portKey) return null;
  for (const figure of figures) {
    const ports = [figure.input, ...figure.outputs].filter((port): port is BoardTerminal => Boolean(port));
    const selected = ports.find(port => port.key === portKey);
    if (!selected || !splitterLinkId(selected)) continue;
    const connected = ports.filter(port => splitterLinkId(port) &&
      (selected === figure.input || port === selected || port === figure.input));
    const summary = selected === figure.input
      ? `${splitterPortLabel(selected)} · ${connected.length === 2 ? '1 salida conectada' : `${connected.length - 1} salidas conectadas`}`
      : connected.map(splitterPortLabel).join(' → ');
    return { selected, summary, keys: new Set(connected.map(port => port.key)) };
  }
  return null;
}
