import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Eye, EyeOff, GripVertical } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import { useDraggablePanel } from '../lib/useDraggablePanel';
import './MapDirectionControl.css';

export default function MapDirectionControl({ enabled, legendOpen }: { enabled: boolean; legendOpen: boolean }) {
  const { current } = useMap();
  const [visible, setVisible] = useState(true);
  const drag = useDraggablePanel('fibermap.mapDirection.position', true);
  const move = (x: number, y: number) => current?.getMap().panBy([x, y], { duration: 180 });
  useEffect(() => {
    if (!enabled) return;
    const handle = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, button, [contenteditable="true"], [role="dialog"]'))) return;
      const steps: Record<string, [number, number]> = { ArrowUp: [0, -80], ArrowDown: [0, 80], ArrowLeft: [-80, 0], ArrowRight: [80, 0] };
      const delta = steps[event.key];
      if (!delta) return;
      event.preventDefault();
      move(...delta);
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [enabled, current]);
  return <div ref={drag.panelRef} className={`map-direction${legendOpen && !drag.moved ? ' legend-expanded' : ''}`} style={drag.style ? { ...drag.style, bottom: 'auto' } : undefined} role="group" aria-label="Controles de dirección del mapa" onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <div className="direction-arrows" id="map-direction-arrows" hidden={!visible}>
      <button className="direction-up" type="button" aria-label="Mover mapa al norte" onClick={() => move(0, -80)}><ArrowUp size={16} /></button>
      <button className="direction-left" type="button" aria-label="Mover mapa al oeste" onClick={() => move(-80, 0)}><ArrowLeft size={16} /></button>
      <button className="direction-right" type="button" aria-label="Mover mapa al este" onClick={() => move(80, 0)}><ArrowRight size={16} /></button>
      <button className="direction-down" type="button" aria-label="Mover mapa al sur" onClick={() => move(0, 80)}><ArrowDown size={16} /></button>
    </div>
    <div className="direction-actions">
      <button type="button" className="direction-grip" title="Arrastra para mover; doble clic para restablecer" aria-label="Mover controles: usa las flechas; Inicio para restablecer" {...drag.headerProps} {...drag.handleProps}><GripVertical size={16} aria-hidden="true" /></button>
      <button type="button" aria-label={visible ? 'Ocultar flechas del mapa' : 'Mostrar flechas del mapa'} aria-expanded={visible} aria-controls="map-direction-arrows" title={visible ? 'Ocultar flechas' : 'Mostrar flechas'} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button>
    </div>
  </div>;
}
