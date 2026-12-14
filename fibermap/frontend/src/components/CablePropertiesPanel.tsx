import { useId, useState } from 'react';
import { ArrowRight, Check, RotateCcw, X } from 'lucide-react';
import { apiJson } from '../lib/api';
import { cableColor, defaultFiberColor, FIBER_COLOR_PRESETS, fiberCountLabel, type FiberRecord } from '../lib/network';
import './CablePropertiesPanel.css';

const STATUS_LABELS: Record<string, string> = {
  PLANNED: 'Planificada', ACTIVE: 'Activa', INACTIVE: 'Inactiva', DAMAGED: 'Dañada',
};

interface CablePropertiesPanelProps {
  cable: FiberRecord;
  canEdit: boolean;
  preview?: string;
  onPreview: (color?: string) => void;
  onSaved: (color: string, inspect: boolean) => void;
  onInspect: () => void;
  onClose: () => void;
}

export default function CablePropertiesPanel({
  cable, canEdit, preview, onPreview, onSaved, onInspect, onClose,
}: CablePropertiesPanelProps) {
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const current = cableColor(cable).toLowerCase();
  const color = canEdit && preview ? preview : current;
  const standard = defaultFiberColor(cable.fiberCount);
  const dirty = color !== current;

  function choose(value: string) {
    setSaved(false);
    setError('');
    onPreview(value === current ? undefined : value);
  }

  async function save(inspect: boolean) {
    if (!canEdit || !dirty || saving) return;
    setSaving(true);
    setError('');
    try {
      const updated = await apiJson<FiberRecord>(`/cables/${cable.id}`, {
        method: 'PATCH', body: JSON.stringify({ color }),
      }, 'No se pudo guardar el color de la fibra.');
      onSaved(cableColor(updated), inspect);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el color de la fibra.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="cable-properties" aria-labelledby={titleId}>
      <header>
        <div>
          <p>Propiedades de fibra</p>
          <h2 id={titleId}>{cable.code}</h2>
          {cable.name && cable.name !== cable.code && <span>{cable.name}</span>}
        </div>
        <button type="button" className="icon-button" aria-label="Cerrar propiedades de fibra" autoFocus onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <div className="cable-properties-summary">
        <span>{fiberCountLabel(cable.fiberCount)}</span>
        {cable.calculatedLengthMeters != null && <span>{Number(cable.calculatedLengthMeters).toFixed(1)} m</span>}
        <span>{STATUS_LABELS[cable.status] ?? cable.status}</span>
      </div>
      <div className="cable-color-info">
        <strong>Color del trazado</strong>
        <span><i style={{ backgroundColor: color }} />{color.toUpperCase()}</span>
      </div>
      {canEdit && (
        <fieldset disabled={saving}>
          <legend className="visually-hidden">Elegir color del trazado</legend>
          <div className="cable-palette">
            {FIBER_COLOR_PRESETS.map(({ value, label }) => (
              <button key={value} type="button" aria-label={label} title={label} aria-pressed={color === value}
                style={{ backgroundColor: value }} onClick={() => choose(value)}>
                {color === value && <Check size={18} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <div className="cable-color-actions">
            <label>
              <input type="color" value={color} onChange={event => choose(event.target.value)} />
              Personalizado
            </label>
            <button type="button" onClick={() => choose(standard)} disabled={color === standard}>
              <RotateCcw size={14} aria-hidden="true" /> Predeterminado
            </button>
          </div>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      {(dirty || saved) && (
        <p role="status">{saving ? 'Guardando…' : dirty ? 'Vista previa sin guardar' : 'Color guardado'}</p>
      )}
      {dirty && (
        <div className="cable-color-actions">
          <button type="button" disabled={saving} onClick={() => choose(current)}>Descartar</button>
          <button type="button" className="btn-primary" disabled={saving} onClick={() => save(false)}>Guardar color</button>
        </div>
      )}
      <button type="button" className={dirty ? 'cable-inspect' : 'cable-inspect btn-primary'} disabled={saving} aria-haspopup="dialog"
        onClick={() => dirty ? save(true) : onInspect()}>
        {dirty ? 'Guardar y abrir inspector' : 'Abrir inspector de fibra'} <ArrowRight size={16} aria-hidden="true" />
      </button>
    </section>
  );
}
