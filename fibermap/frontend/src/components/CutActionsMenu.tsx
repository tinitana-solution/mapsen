import { X } from 'lucide-react';
import { useState } from 'react';
import { remainingSlack } from '../lib/slackAllocation';
import './CutActionsMenu.css';

interface CutActionsMenuProps {
  cableCode: string;
  latitude: number;
  longitude: number;
  onCreateManga: () => void;
  onReserve: () => void;
  onChooseAnother: () => void;
  onCancel: () => void;
  onPreview: () => Promise<{ reservations: Array<{ id: string; locationCode: string; locationType: string; meters: string }> }>;
  onSplit: (allocations: Array<{ slackId: string; leftMeters: string; expectedMeters: string }>) => Promise<void>;
}

export function CutCableChoice({ deviceCode, cables, onChoose, onCancel }: { deviceCode: string; cables: Array<{ id: string; code: string }>; onChoose: (id: string) => void; onCancel: () => void }) {
  return <section className="cut-actions-menu" aria-label="Elegir fibra para cortar">
    <header><h3>Selecciona la fibra</h3><button type="button" className="cut-actions-close" onClick={onCancel} aria-label="Cerrar selección"><X size={18} /></button></header>
    <p>Varias fibras llegan a {deviceCode}. Elige cuál quieres cortar en este dispositivo.</p>
    {cables.map(cable => <button type="button" className="btn-secondary" key={cable.id} onClick={() => onChoose(cable.id)}>{cable.code}</button>)}
  </section>;
}

export default function CutActionsMenu({ cableCode, latitude, longitude, onCreateManga, onReserve, onChooseAnother, onCancel, onPreview, onSplit }: CutActionsMenuProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reservations, setReservations] = useState<Array<{ id: string; locationCode: string; locationType: string; meters: string }> | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const split = async (allocations: Array<{ slackId: string; leftMeters: string; expectedMeters: string }>) => {
    if (!window.confirm(`Se dividirá ${cableCode} en dos cables independientes y sin continuidad entre ellos. ¿Continuar?`)) return;
    setBusy(true); setError(null);
    try { await onSplit(allocations); } catch (err) { setError(err instanceof Error ? err.message : 'No se pudo dividir la fibra.'); } finally { setBusy(false); }
  };
  const prepare = async () => {
    setBusy(true); setError(null);
    try {
      const result = await onPreview();
      if (result.reservations.length) { setReservations(result.reservations); setAmounts({}); }
      else { setBusy(false); await split([]); }
    } catch (err) { setError(err instanceof Error ? err.message : 'No se pudieron consultar las reservas.'); }
    finally { setBusy(false); }
  };
  const submitAllocations = () => {
    if (!reservations) return;
    const invalid = reservations.some(item => remainingSlack(item.meters, amounts[item.id] ?? '') === null);
    if (invalid) { setError('Indica metros válidos para el tramo original, entre cero y el total de cada reserva.'); return; }
    void split(reservations.map(item => ({ slackId: item.id, leftMeters: amounts[item.id], expectedMeters: item.meters })));
  };
  return <section className="cut-actions-menu" aria-label="Opciones para el punto seleccionado">
    <header><h3>Punto seleccionado</h3><button type="button" className="cut-actions-close" onClick={onCancel} disabled={busy} aria-label="Cerrar opciones"><X size={18} /></button></header>
    <p><strong>{cableCode}</strong> · {latitude.toFixed(6)}, {longitude.toFixed(6)}</p>
    <p className="cut-actions-warning" role="status">El corte aún no se ha aplicado. Las reservas se conservarán en los tramos correspondientes.</p>
    {error && <p className="cut-actions-warning" role="alert">{error}</p>}
    {reservations ? <>
      <p>Reparte los metros de cada reserva ubicada en el punto de corte. El tramo original conserva el inicio del trazado; el tramo nuevo continúa desde el corte. Sus metros se calculan automáticamente.</p>
      {reservations.map(item => <div className="cut-reserve-allocation" key={item.id}>
        <strong>{item.locationCode} · {item.meters} m</strong>
        <label>Tramo original (m)<input type="number" min="0" max={item.meters} step="any" inputMode="decimal" value={amounts[item.id] ?? ''} disabled={busy} onChange={event => setAmounts(current => ({ ...current, [item.id]: event.target.value }))} /></label>
        <span>Tramo nuevo: {remainingSlack(item.meters, amounts[item.id] ?? '') ?? '—'} m</span>
      </div>)}
      <button type="button" className="btn-primary" disabled={busy} onClick={submitAllocations}>{busy ? 'Dividiendo…' : 'Confirmar reparto y cortar'}</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setReservations(null); setError(null); }}>Volver a opciones</button>
    </> : <button type="button" className="btn-primary" disabled={busy} onClick={() => void prepare()}>{busy ? 'Consultando…' : 'Cortar y dividir en dos cables'}</button>}
    <button type="button" className="btn-secondary" disabled={busy} onClick={onCreateManga}>Colocar manga sin cortar</button>
    <button type="button" className="btn-secondary" disabled={busy} onClick={onReserve}>Agregar reserva</button>
    <p className="cut-actions-pending">Para la reserva, selecciona un poste, una caja NAP o una manga.</p>
    <p className="cut-actions-pending">El corte manteniendo un solo cable todavía no está disponible.</p>
    <button type="button" className="btn-secondary" disabled={busy} onClick={onChooseAnother}>Elegir otro punto</button>
  </section>;
}
