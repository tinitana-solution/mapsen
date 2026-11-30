import { useState } from 'react';
import { Layers } from 'lucide-react';
import { BASE_MAP_OPTIONS, type BaseMapId } from '../lib/baseMaps';
import './MapLayerControl.css';

interface Props {
  current: BaseMapId;
  defaultMap: BaseMapId;
  onChange: (id: BaseMapId) => void;
  onSaveDefault: () => Promise<void>;
}

export default function MapLayerControl({ current, defaultMap, onChange, onSaveDefault }: Props) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try { await onSaveDefault(); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar la capa predeterminada.'); }
    finally { setSaving(false); }
  };
  return <div className="map-layer-control" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onTouchStart={(event) => event.stopPropagation()}>
    <button type="button" className="map-layer-toggle" aria-label="Capas del mapa" aria-expanded={open} aria-controls="map-layer-menu" onClick={() => setOpen(!open)}><Layers size={19} aria-hidden="true" /> <span>Capas</span></button>
    {open && <div id="map-layer-menu" className="map-layer-menu" role="region" aria-label="Capas del mapa">
      <strong>Mapa base</strong>
      {BASE_MAP_OPTIONS.map((option) => <label className="map-layer-option" key={option.id}>
        <input type="radio" name="base-map" value={option.id} checked={current === option.id} onChange={() => { setError(null); onChange(option.id); }} />
        <span>{option.label}{defaultMap === option.id && <small>Predeterminada</small>}</span>
      </label>)}
      <button type="button" className="map-layer-save" disabled={saving || current === defaultMap} onClick={save}>{saving ? 'Guardando…' : current === defaultMap ? 'Capa predeterminada' : 'Usar como predeterminada'}</button>
      {error && <p className="map-layer-error" role="alert">{error}</p>}
    </div>}
  </div>;
}
