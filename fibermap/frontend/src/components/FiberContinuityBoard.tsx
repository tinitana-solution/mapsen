import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Cable, GitFork } from 'lucide-react';
import { fiberColorHex, fiberColorLabel, textOnColor } from '../lib/fiberColors';
import { fiberSideUnavailable } from '../lib/fusionAvailability';
import {
  splitterFiguresFor, splitterLinesFor, splitterLinkId, splitterPath, splitterPortLabel, splitterSelection,
  type DiagramPoint as Point,
} from '../lib/splitterDiagram';
import CableRenameButton from './CableRenameButton';
import './FiberContinuityBoard.css';

export interface BoardFiber { id: string; number: number; color: string; status: string; service: string | null; description?: string | null; links?: string[]; }
export interface BoardCable { cableId: string; code: string; role: string; buffers: Array<{ number: number; color: string; fibers: BoardFiber[] }>; }
export interface BoardTerminal { key: string; group: string; label: string; status: string; splitter?: { id: string; code: string; name: string | null; ratio: string }; fibers: Array<{ fiberId: string; cableId: string; cableCode: string; number: number; color: string; linkId?: string }>; connectionIds: string[]; peers?: string[]; }
export interface BoardFiberMapping { id: string; inputFiberId: string; outputFiberId: string; }
interface SelectedFiber { fiber: BoardFiber; cableCode: string; side: 'IN' | 'OUT' }
interface Props {
  canEdit: boolean;
  cables: BoardCable[];
  terminals: BoardTerminal[];
  directMappings?: BoardFiberMapping[];
  lastCreatedDirectId?: string | null;
  showSplicePassThrough?: boolean;
  busy?: boolean;
  onSplice?: (source: BoardFiber, sourceCable: string, target: BoardFiber, targetCable: string) => Promise<void>;
  onRemoveSplice?: (connectionId: string) => Promise<void>;
  onOpenFusion?: () => void;
  onSaveDescription?: (fiber: BoardFiber, description: string) => Promise<void>;
  onRenameCable?: (id: string, code: string) => Promise<void>;
  onCreateSplitter?: (ratio: '1:8' | '1:16', name: string) => Promise<void>;
  onRemoveSplitter?: (splitterId: string, splitterName: string, connectionCount: number) => Promise<void>;
  onConnect: (fiber: BoardFiber, cableCode: string, terminal: BoardTerminal) => Promise<void>;
}

const isInputCable = (cable: BoardCable) => cable.role !== 'START';
const isOutputCable = (cable: BoardCable) => cable.role !== 'END';
const pointKey = (side: 'IN' | 'OUT', fiberId: string) => `${side}:${fiberId}`;
// Conector ortogonal, como draw.io: sale recto del hilo, cambia de dirección solo en ángulos de
// 90° y vuelve a entrar recto. Sus puntos se recalculan cuando el panel cambia de tamaño.
const orthogonalPath = (from: Point, to: Point) => {
  const horizontalDistance = Math.abs(to.x - from.x);
  if (Math.abs(to.y - from.y) < 1 || horizontalDistance < 1) return `M ${from.x} ${from.y} H ${to.x}`;
  const middleX = from.x + (to.x - from.x) / 2;
  return `M ${from.x} ${from.y} H ${middleX} V ${to.y} H ${to.x}`;
};

export function FiberDescriptionInput({ fiber, disabled, onSave }: { fiber: BoardFiber; disabled: boolean; onSave: (fiber: BoardFiber, description: string) => Promise<void> }) {
  const [value, setValue] = useState(fiber.description ?? '');
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(fiber.description ?? ''), [fiber.description, fiber.id]);
  const commit = async () => {
    const description = value.trim();
    if (description === (fiber.description ?? '')) return;
    setSaving(true);
    try { await onSave(fiber, description); } catch { /* El aviso de error lo muestra la tabla. */ } finally { setSaving(false); }
  };
  return <input className="splice-fiber-description" value={value} disabled={disabled || saving} placeholder="Descripción" aria-label={`Descripción del hilo ${fiber.number}`} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onChange={(event) => setValue(event.target.value)} onBlur={() => void commit()} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.preventDefault(); setValue(fiber.description ?? ''); } }} />;
}

export default function FiberContinuityBoard({ canEdit, cables, terminals, directMappings = [], lastCreatedDirectId, showSplicePassThrough = false, busy = false, onSplice, onRemoveSplice, onOpenFusion, onSaveDescription, onRenameCable, onCreateSplitter, onRemoveSplitter, onConnect }: Props) {
  const boardRef = useRef<HTMLDivElement>(null);
  const fiberRefs = useRef(new Map<string, HTMLElement>());
  const terminalRefs = useRef(new Map<string, HTMLElement>());
  const suppressNextFiberClick = useRef(false);
  const [points, setPoints] = useState<{ fibers: Map<string, Point>; terminals: Map<string, Point> }>({ fibers: new Map(), terminals: new Map() });
  const [selected, setSelected] = useState<SelectedFiber | null>(null);
  const [dragging, setDragging] = useState<(SelectedFiber & { from: Point; cursor: Point }) | null>(null);
  const [boardNotice, setBoardNotice] = useState<string | null>(null);
  const [removing, setRemovalMode] = useState(false);
  const removalMode = canEdit && removing;
  const [highlightedConnectionId, setHighlightedConnectionId] = useState<string | null>(null);
  const [splitterName, setSplitterName] = useState('');
  const [showDirect, setShowDirect] = useState(true);
  const [showSplitters, setShowSplitters] = useState(true);
  const [focusedPort, setFocusedPort] = useState<string | null>(null);
  const splitterFigures = useMemo(() => splitterFiguresFor(terminals), [terminals]);
  const previousFigures = useRef(splitterFigures);
  useEffect(() => {
    if (!lastCreatedDirectId) return;
    setShowDirect(true);
    setFocusedPort(null);
    setHighlightedConnectionId(lastCreatedDirectId);
  }, [lastCreatedDirectId]);
  useEffect(() => {
    // Una fusión guardada debe quedar visible aunque el usuario haya ocultado
    // los splitters antes de abrir el diálogo. Recargar la tabla no cambia el filtro.
    const previous = new Map(previousFigures.current.flatMap(figure =>
      [figure.input, ...figure.outputs].map(port => [port?.key, splitterLinkId(port)] as const)));
    previousFigures.current = splitterFigures;
    const ports = splitterFigures.flatMap(figure => [...figure.outputs, figure.input]);
    const added = ports.find(port => port && splitterLinkId(port) && previous.get(port.key) !== splitterLinkId(port));
    if (added || ports.some(port => port && !previous.has(port.key))) setShowSplitters(true);
    if (added) {
      setFocusedPort(added.key);
      setHighlightedConnectionId(null);
    }
  }, [splitterFigures]);
  const inputCables = cables.filter(isInputCable);
  const outputCables = cables.filter(isOutputCable);
  const mappedInputFiberIds = new Set(directMappings.map((mapping) => mapping.inputFiberId));
  const mappedOutputFiberIds = new Set(directMappings.map((mapping) => mapping.outputFiberId));
  const cableById = new Map(cables.map((cable) => [cable.cableId, cable]));
  const fiberLabels = new Map<string, string>();
  for (const cable of cables) {
    for (const buffer of cable.buffers) {
      for (const fiber of buffer.fibers) {
        fiberLabels.set(fiber.id, `${cable.code} · hilo ${fiber.number}`);
      }
    }
  }
  const connectionsById = new Map<string, string[]>();
  for (const mapping of directMappings) {
    connectionsById.set(mapping.id, [
      fiberLabels.get(mapping.inputFiberId) ?? 'Hilo de entrada',
      fiberLabels.get(mapping.outputFiberId) ?? 'Hilo de salida',
    ]);
  }
  // Incluir también enlaces de terminales aunque no tengan hilos visibles.
  for (const terminal of terminals) {
    const linkId = terminal.key.startsWith('SPLITTER_') ? splitterLinkId(terminal) : undefined;
    const ids = linkId ? new Set([...terminal.connectionIds, linkId]) : terminal.connectionIds;
    for (const connectionId of ids) {
      const labels = connectionsById.get(connectionId) ?? [];
      const label = terminal.key.startsWith('SPLITTER_') ? splitterPortLabel(terminal) : terminal.label;
      if (!labels.includes(label)) labels.push(label);
      connectionsById.set(connectionId, labels);
    }
  }
  const removableConnections = [...connectionsById.entries()].map(([id, labels]) => ({ id, label: labels.join(' ⟷ ') }));
  const removeSingleConnection = (connectionId: string) => {
    if (!removalMode || !onRemoveSplice || busy) return;
    void onRemoveSplice(connectionId).then(() => setRemovalMode(false));
  };

  const updatePoints = useCallback(() => {
    const board = boardRef.current;
    if (!board) return;
    const boardRect = board.getBoundingClientRect();
    const center = (element: HTMLElement): Point => { const rect = element.getBoundingClientRect(); return { x: rect.left - boardRect.left + rect.width / 2, y: rect.top - boardRect.top + rect.height / 2 }; };
    const terminalAnchor = (key: string, element: HTMLElement): Point => {
      const rect = element.getBoundingClientRect();
      const x = rect.left - boardRect.left + rect.width / 2;
      // La entrada física se ubica en la punta inferior y los puertos de salida comienzan ocho
      // píxeles por encima del botón, donde termina la pequeña barra vertical del símbolo.
      if (key.startsWith('SPLITTER_INPUT:')) return { x, y: rect.bottom - boardRect.top };
      if (key.startsWith('SPLITTER_OUTPUT:')) return { x, y: rect.top - boardRect.top - 8 };
      return center(element);
    };
    setPoints({ fibers: new Map([...fiberRefs.current.entries()].map(([key, el]) => [key, center(el)])), terminals: new Map([...terminalRefs.current.entries()].map(([key, el]) => [key, terminalAnchor(key, el)])) });
  }, []);
  const bindTerminalRef = (key: string) => (element: HTMLElement | null) => {
    if (element) terminalRefs.current.set(key, element);
    else terminalRefs.current.delete(key);
  };

  useLayoutEffect(() => {
    updatePoints();
    const observer = new ResizeObserver(updatePoints);
    if (boardRef.current) observer.observe(boardRef.current);
    window.addEventListener('resize', updatePoints);
    return () => { observer.disconnect(); window.removeEventListener('resize', updatePoints); };
  }, [cables, terminals, updatePoints, showSplitters]);

  const freeSpliceTerminal = () => terminals.find((terminal) => terminal.fibers.length === 0 && (terminal.key.startsWith('BOX_PORT_NUMBER:') || terminal.key.startsWith('BOX_PORT:')));
  const connectToTerminal = async (item: SelectedFiber, terminal: BoardTerminal) => { await onConnect(item.fiber, item.cableCode, terminal); setSelected(null); };
  const splice = async (source: SelectedFiber, target: SelectedFiber) => {
    if (!canEdit || source.side === target.side || source.fiber.id === target.fiber.id) return;
    if (onSplice) {
      await onSplice(source.fiber, source.cableCode, target.fiber, target.cableCode);
      setSelected(null);
      return;
    }
    const terminal = freeSpliceTerminal();
    if (!terminal) {
      setBoardNotice('No hay un puerto de empalme libre. Aumenta la capacidad de la manga o libera uno.');
      return;
    }
    setBoardNotice(null);
    await onConnect(source.fiber, source.cableCode, terminal);
    await onConnect(target.fiber, target.cableCode, terminal);
    setSelected(null);
  };

  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => { const rect = boardRef.current?.getBoundingClientRect(); if (rect) setDragging((current) => current ? { ...current, cursor: { x: event.clientX - rect.left, y: event.clientY - rect.top } } : null); };
    const end = async (event: PointerEvent) => {
      const element = document.elementFromPoint(event.clientX, event.clientY);
      const terminalKey = element?.closest<HTMLElement>('[data-splice-terminal]')?.dataset.spliceTerminal;
      const fiberKey = element?.closest<HTMLElement>('[data-sheet-fiber]')?.dataset.sheetFiber;
      const active = dragging;
      setDragging(null);
      if (!canEdit || busy || !active) return;
      const terminal = terminals.find((item) => item.key === terminalKey);
      if (terminal) { await connectToTerminal(active, terminal); return; }
      if (!fiberKey) return;
      const [side, fiberId] = fiberKey.split(':') as ['IN' | 'OUT', string];
      const cable = (side === 'IN' ? inputCables : outputCables).find((item) => item.buffers.some((buffer) => buffer.fibers.some((fiber) => fiber.id === fiberId)));
      const fiber = cable?.buffers.flatMap((buffer) => buffer.fibers).find((item) => item.id === fiberId);
      if (cable && fiber) {
        const target = { fiber, cableCode: cable.code, side };
        // Un clic corto sobre el segundo hilo también completa el empalme. Se conserva la selección
        // previa; en un arrastre se toma el hilo desde el que comenzó el gesto.
        const source = selected && selected.side !== target.side ? selected : active;
        if (source.fiber.id !== target.fiber.id && source.side !== target.side) {
          suppressNextFiberClick.current = true;
          await splice(source, target);
        }
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end, { once: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); };
  }, [canEdit, busy, dragging, inputCables, outputCables, selected, terminals]);

  const chooseFiber = (item: SelectedFiber) => {
    if (busy || item.fiber.links?.length) return;
    if (selected && selected.side !== item.side) { void splice(selected, item); return; }
    setSelected((current) => current?.fiber.id === item.fiber.id && current.side === item.side ? null : item);
  };
  const beginDrag = (event: React.PointerEvent<HTMLElement>, item: SelectedFiber) => {
    if (busy || item.fiber.links?.length) return;
    const from = points.fibers.get(pointKey(item.side, item.fiber.id)); const rect = boardRef.current?.getBoundingClientRect();
    if (!from || !rect) return;
    // No cambiamos `selected` todavía: así el clic en un segundo hilo conserva la primera
    // selección y puede unir ambos lados. Si se arrastra, `dragging` es quien lleva el origen.
    event.preventDefault(); setDragging({ ...item, from, cursor: { x: event.clientX - rect.left, y: event.clientY - rect.top } });
  };

  const lines: Array<{ id: string; from: string; to: string; sourceColor: string; targetColor: string; removable?: boolean; connectionId?: string }> = [];
  const inputFibers = new Map(inputCables.flatMap((cable) => cable.buffers.flatMap((buffer) => buffer.fibers.map((fiber) => [fiber.id, fiber] as const))));
  const outputFibers = new Map(outputCables.flatMap((cable) => cable.buffers.flatMap((buffer) => buffer.fibers.map((fiber) => [fiber.id, fiber] as const))));
  if (showSplicePassThrough) {
    for (const cable of cables.filter((item) => item.role === 'PASS')) {
      for (const fiber of cable.buffers.flatMap((buffer) => buffer.fibers)) {
        if (mappedInputFiberIds.has(fiber.id) || mappedOutputFiberIds.has(fiber.id) || fiber.links?.length) continue;
        lines.push({ id: `pass-${fiber.id}`, from: pointKey('IN', fiber.id), to: pointKey('OUT', fiber.id), sourceColor: fiber.color, targetColor: fiber.color });
      }
    }
  }
  for (const mapping of directMappings) {
    const source = inputFibers.get(mapping.inputFiberId);
    const target = outputFibers.get(mapping.outputFiberId);
    if (source && target) lines.push({ id: `direct-${mapping.id}`, from: pointKey('IN', mapping.inputFiberId), to: pointKey('OUT', mapping.outputFiberId), sourceColor: source.color, targetColor: target.color, removable: true, connectionId: mapping.id });
  }
  for (const terminal of terminals) {
    if (terminal.key.startsWith('SPLITTER_') || terminal.fibers.length < 2) continue;
    const first = terminal.fibers.find((fiber) => { const cable = cableById.get(fiber.cableId); return cable && isInputCable(cable); });
    const second = terminal.fibers.find((fiber) => { const cable = cableById.get(fiber.cableId); return fiber.fiberId !== first?.fiberId && cable && isOutputCable(cable); });
    if (first && second) lines.push({ id: terminal.key, from: pointKey('IN', first.fiberId), to: pointKey('OUT', second.fiberId), sourceColor: first.color, targetColor: second.color });
  }
  const hasSplitters = showSplitters && splitterFigures.length > 0;
  const splitterLines = hasSplitters ? splitterLinesFor(splitterFigures, inputFibers, outputFibers) : [];
  const splitterByFiber = new Map(splitterLines.map(line => [line.fiberKey, line]));
  const focus = showSplitters && !removalMode ? splitterSelection(splitterFigures, focusedPort) : null;
  const togglePort = (key: string) => {
    setHighlightedConnectionId(null);
    setFocusedPort(current => current === key ? null : key);
  };
  const renderPort = (port: BoardTerminal, number?: number) => {
    const linkId = splitterLinkId(port);
    const color = port.fibers[0]?.color;
    const label = splitterPortLabel(port);
    const hint = removalMode && linkId ? `Eliminar conexión de ${label}` : label;
    return <button type="button" key={port.key} ref={bindTerminalRef(port.key)}
      className={`splice-port ${number === undefined ? 'is-input' : 'is-output'} ${linkId ? 'is-used' : ''} ${focus?.keys.has(port.key) ? 'is-highlighted' : ''} ${removalMode && linkId ? 'is-removable' : ''}`}
      style={color ? { '--port-color': fiberColorHex(color), '--port-text': textOnColor(color) } as React.CSSProperties : undefined}
      title={hint} aria-label={hint} aria-pressed={removalMode ? undefined : focus?.selected.key === port.key}
      disabled={busy || !linkId}
      onClick={() => linkId && (removalMode ? removeSingleConnection(linkId) : togglePort(port.key))}>
      {number ?? 'Entrada'}
    </button>;
  };

  const renderSide = (title: string, side: 'IN' | 'OUT', sideCables: BoardCable[]) => (
    <section className={`splice-sheet-side splice-sheet-${side.toLowerCase()}`} aria-label={title}>
      <h3>{title}</h3>
      {sideCables.length === 0 && <p className="splice-sheet-empty">No hay fibras en este lado.</p>}
      {sideCables.map((cable) => <article className="splice-sheet-cable" key={`${side}-${cable.cableId}`}>
        <header>
          <Cable size={14} aria-hidden="true" />
          <strong title={cable.code}>{cable.code}</strong>
          {canEdit && onRenameCable && <CableRenameButton cableId={cable.cableId} code={cable.code} disabled={busy} onRename={onRenameCable} />}
          <span>{side === 'IN' ? 'Entrada' : 'Salida'}</span>
        </header>
        {cable.buffers.map((buffer) => <section className="splice-sheet-buffer" key={`${side}-${cable.cableId}-${buffer.number}`}>
          <h4>Buffer {buffer.number} · {fiberColorLabel(buffer.color)}</h4>
          {buffer.fibers.map((fiber) => {
            const item: SelectedFiber = { fiber, cableCode: cable.code, side };
            const directMapping = directMappings.find((mapping) => side === 'IN' ? mapping.inputFiberId === fiber.id : mapping.outputFiberId === fiber.id);
            // La misma fibra se puede usar una vez como Entrada y otra como Salida. El bloqueo se
            // calcula por lado, no solo por id de hilo.
            const linked = fiberSideUnavailable(fiber, side, onOpenFusion ? cable.role : '', directMappings, terminals);
            const active = selected?.fiber.id === fiber.id && selected.side === side;
            const route = splitterByFiber.get(pointKey(side, fiber.id));
            const highlighted = route ? focus?.keys.has(route.portKey) : showDirect && directMapping?.id === highlightedConnectionId;
            const pin = <i ref={(el) => { const key = pointKey(side, fiber.id); if (el) fiberRefs.current.set(key, el); else fiberRefs.current.delete(key); }} className="splice-fiber-pin" aria-hidden="true" />;
            const description = onSaveDescription && <FiberDescriptionInput fiber={fiber} disabled={busy || !canEdit} onSave={onSaveDescription} />;
            const title = route?.label ?? (directMapping ? 'Haz clic para resaltar su conexión' : linked ? `Conectado a ${fiber.links?.join(', ')}` : !canEdit ? undefined : onOpenFusion ? 'Usa “Fusionar por buffers”' : 'Arrastra al cuadro opuesto');
            return <div key={pointKey(side, fiber.id)} data-sheet-fiber={pointKey(side, fiber.id)}
              className={`splice-sheet-fiber ${active ? 'is-selected' : ''} ${linked ? 'is-linked' : ''} ${route ? 'has-route' : ''} ${highlighted ? 'is-highlighted' : ''} ${busy ? 'is-disabled' : ''}`}
              style={{ '--fiber-color': fiberColorHex(fiber.color), '--fiber-text': textOnColor(fiber.color) } as React.CSSProperties}
              aria-disabled={busy} title={title}
              onPointerDown={(event) => { if (canEdit && !busy && !linked && !onOpenFusion) beginDrag(event, item); }}
              onClick={() => {
                if (busy || removalMode) return;
                if (suppressNextFiberClick.current) { suppressNextFiberClick.current = false; return; }
                if (route) { togglePort(route.portKey); return; }
                if (directMapping) {
                  setShowDirect(true);
                  setFocusedPort(null);
                  setHighlightedConnectionId(current => current === directMapping.id ? null : directMapping.id);
                  return;
                }
                if (canEdit && !linked && !onOpenFusion) chooseFiber(item);
              }}>
              {side === 'OUT' && pin}
              <b>{String(fiber.number).padStart(2, '0')}</b>
              <span>Hilo {String(fiber.number).padStart(2, '0')}</span>
              {description}
              <em>{fiber.service || (linked ? 'Conectado' : 'Disponible')}</em>
              {side === 'IN' && pin}
            </div>;
          })}
        </section>)}
      </article>)}
    </section>
  );

  return <section className={canEdit ? 'splice-sheet' : 'splice-sheet is-read-only'} aria-label="Hoja de empalmes">
    <header className="splice-sheet-header"><GitFork size={17} aria-hidden="true" /><div><strong>Mapa de continuidad</strong><span>Selecciona un hilo o un puerto conectado para resaltar su ruta.</span>{boardNotice && <small className="splice-sheet-notice">{boardNotice}</small>}</div>{canEdit && onOpenFusion && <button type="button" className="splice-fusion-open" disabled={busy} onClick={onOpenFusion}>Fusionar por buffers</button>}{canEdit && onRemoveSplice && <button type="button" className={`splice-remove-toggle ${removalMode ? 'is-active' : ''}`} disabled={busy || removableConnections.length === 0} title={removableConnections.length === 0 ? 'No hay conexiones registradas para eliminar' : undefined} onClick={() => setRemovalMode((active) => !active)}>{removalMode ? 'Cancelar borrado' : `Eliminar conexiones${removableConnections.length ? ` (${removableConnections.length})` : ''}`}</button>}</header>
    <div className="splice-visibility" role="group" aria-label="Mostrar conexiones">
      <button type="button" aria-pressed={showDirect}
        onClick={() => setShowDirect(current => !current)}>
        Conexiones directas
      </button>
      <button type="button" aria-pressed={showSplitters}
        onClick={() => { setShowSplitters(current => !current); setFocusedPort(null); }}>
        Conexiones de splitter
      </button>
      {focus && <span role="status" className="splice-focus">
        {focus.summary}
        <button type="button" onClick={() => setFocusedPort(null)}>Quitar resaltado</button>
      </span>}
    </div>
    {removalMode && <div className="splice-removal-list" role="status"><strong>Elige una conexión para eliminar:</strong>{removableConnections.map((connection) => <button key={connection.id} type="button" disabled={busy} onClick={() => void onRemoveSplice?.(connection.id).then(() => setRemovalMode(false))}>{connection.label || 'Conexión sin hilo'}</button>)}</div>}
    <div className="splice-scroll" tabIndex={0} role="region" aria-label="Diagrama de conexiones">
    <div className={`splice-sheet-canvas${hasSplitters ? ' has-splitters' : ''}`} ref={boardRef}>
      <svg className={`splice-sheet-lines${removalMode ? ' is-removal-mode' : ''}`}
        aria-label={removalMode ? 'Selecciona una línea para eliminar su conexión' : 'Fusiones entre hilos y puertos'}
        width="100%" height="100%">
        {showDirect && lines.map(line => {
          const from = points.fibers.get(line.from);
          const to = points.fibers.get(line.to);
          if (!from || !to) return null;
          const highlighted = line.connectionId === highlightedConnectionId;
          return <g key={line.id} opacity={focus ? 0.15 : 1}>
            <defs>
              <linearGradient id={`splice-gradient-${line.id}`} gradientUnits="userSpaceOnUse" x1={from.x} y1={from.y} x2={to.x} y2={to.y}>
                <stop offset="50%" stopColor={fiberColorHex(line.sourceColor)} />
                <stop offset="50%" stopColor={fiberColorHex(line.targetColor)} />
              </linearGradient>
            </defs>
            <path className={`${removalMode && line.removable ? 'is-removable' : ''} ${highlighted ? 'is-highlighted' : ''}`}
              d={orthogonalPath(from, to)} stroke={`url(#splice-gradient-${line.id})`}
              onClick={() => line.connectionId && removeSingleConnection(line.connectionId)} />
          </g>;
        })}
        {splitterLines.map(line => {
          const port = points.terminals.get(line.portKey);
          const fiber = points.fibers.get(line.fiberKey);
          if (!port || !fiber) return null;
          const highlighted = focus?.keys.has(line.portKey);
          return <path key={line.id} d={splitterPath(line, port, fiber)}
            className={`is-splitter ${removalMode ? 'is-removable' : ''} ${highlighted ? 'is-highlighted' : ''} ${focus && !highlighted ? 'is-muted' : ''}`}
            stroke={fiberColorHex(line.color)}
            onClick={() => removalMode ? removeSingleConnection(line.connectionId) : togglePort(line.portKey)}>
            <title>{line.label}</title>
          </path>;
        })}
        {dragging && <path className="is-dragging" d={orthogonalPath(dragging.from, dragging.cursor)} stroke={fiberColorHex(dragging.fiber.color)} />}
      </svg>
      {renderSide('Entradas', 'IN', inputCables)}
      {renderSide('Salidas', 'OUT', outputCables)}
      {hasSplitters && <section className="splice-splitter-figures" aria-label="Splitters">
        {splitterFigures.map(splitter => {
          const connected = splitter.outputs.filter(output => splitterLinkId(output)).length;
          const connectionCount = new Set([splitter.input, ...splitter.outputs].flatMap(port => port?.connectionIds ?? [])).size;
          return <article className="splice-splitter-figure" key={splitter.id} aria-label={splitter.title}>
            <div className="splice-splitter-output-lines">
              {splitter.outputs.map((port, index) => renderPort(port, Number(port.label.match(/\d+$/)?.[0] ?? index + 1)))}
            </div>
            <div className="splice-splitter-triangle" title={splitter.title}>
              <strong>{splitter.title}</strong>
              <span>{splitter.ratio} · {connected} de {splitter.outputs.length} en uso</span>
            </div>
            {splitter.input && renderPort(splitter.input)}
            {canEdit && onRemoveSplitter && <button type="button" className="splice-splitter-remove" disabled={busy}
              onClick={() => void onRemoveSplitter(splitter.id, splitter.title, connectionCount)}>Eliminar splitter</button>}
          </article>;
        })}
      </section>}
      {canEdit && onCreateSplitter && <footer className="splice-splitter-footer">
        <div><strong>Crear splitter en esta manga</strong><span>Una entrada común y 8 o 16 salidas.</span></div>
        <label>Nombre <input value={splitterName} maxLength={100} placeholder="Opcional" disabled={busy} onChange={(event) => setSplitterName(event.target.value)} /></label>
        <button type="button" disabled={busy} onClick={() => void onCreateSplitter('1:8', splitterName.trim()).then(() => setSplitterName('')).catch(() => undefined)}>Crear splitter 1:8</button>
        <button type="button" disabled={busy} onClick={() => void onCreateSplitter('1:16', splitterName.trim()).then(() => setSplitterName('')).catch(() => undefined)}>Crear splitter 1:16</button>
      </footer>}
    </div>
    </div>
  </section>;
}
