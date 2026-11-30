import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { useEffect } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import './MapDirectionControl.css';

export default function MapDirectionControl({ enabled }: { enabled: boolean }) {
  const { current } = useMap();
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
  return <div className="map-direction" role="group" aria-label="Mover el mapa" onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <button className="direction-up" type="button" aria-label="Mover mapa al norte" onClick={() => move(0, -80)}><ArrowUp size={16} /></button>
    <button className="direction-left" type="button" aria-label="Mover mapa al oeste" onClick={() => move(-80, 0)}><ArrowLeft size={16} /></button>
    <button className="direction-right" type="button" aria-label="Mover mapa al este" onClick={() => move(80, 0)}><ArrowRight size={16} /></button>
    <button className="direction-down" type="button" aria-label="Mover mapa al sur" onClick={() => move(0, 80)}><ArrowDown size={16} /></button>
  </div>;
}
