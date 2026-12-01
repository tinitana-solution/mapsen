import { MousePointer2, Box, Route, LayoutGrid, Cylinder, Scissors, Infinity as InfinityIcon } from 'lucide-react';
import { useState } from 'react';
import './MapToolbar.css';

interface MapToolbarProps {
  activeTool: string;
  onToolSelect: (tool: string) => void;
}

const TOOLS = [
  { id: 'select', icon: MousePointer2, label: 'Seleccionar' },
  { id: 'add-odf', icon: LayoutGrid, label: 'Agregar ODF' },
  { id: 'add-manga', icon: Cylinder, label: 'Agregar manga' },
  { id: 'add-nap', icon: Box, label: 'Agregar caja NAP' },
  { id: 'add-cable', icon: Route, label: 'Trazar fibra' },
  { id: 'reserve', icon: InfinityIcon, label: 'Reserva' },
];

export function MapToolbar({ activeTool, onToolSelect }: MapToolbarProps) {
  const [mangaMenuOpen, setMangaMenuOpen] = useState(false);
  const [operationsOpen, setOperationsOpen] = useState(false);
  return (
    <div className="map-toolbar" role="toolbar" aria-label="Herramientas del mapa" aria-orientation="horizontal">
      {TOOLS.map((tool) => (
        <button
          key={tool.id}
          className={`toolbar-btn icon-button ${activeTool === tool.id || (tool.id === 'add-manga' && activeTool === 'add-manga-empalme') ? 'active' : ''}`}
          onClick={() => {
            setOperationsOpen(false);
            if (tool.id === 'add-manga') setMangaMenuOpen((open) => !open);
            else { setMangaMenuOpen(false); onToolSelect(tool.id); }
          }}
          title={tool.label}
          aria-label={tool.label}
          aria-pressed={activeTool === tool.id || (tool.id === 'add-manga' && activeTool === 'add-manga-empalme')}
          aria-expanded={tool.id === 'add-manga' ? mangaMenuOpen : undefined}
        >
          <tool.icon size={20} aria-hidden="true" />
          <span className="tooltip">{tool.label}</span>
        </button>
      ))}
      <button type="button" className={`toolbar-btn icon-button ${operationsOpen || activeTool.startsWith('fiber-operation-') ? 'active' : ''}`} aria-label="Operaciones de fibra" title="Operaciones de fibra" aria-expanded={operationsOpen} onClick={() => { setMangaMenuOpen(false); setOperationsOpen(open => !open); }}>
        <Scissors size={20} aria-hidden="true" /><span className="tooltip">Operaciones de fibra</span>
      </button>
      {mangaMenuOpen && <div className="manga-tool-menu" role="group" aria-label="Tipo de manga">
        <button type="button" onClick={() => { onToolSelect('add-manga'); setMangaMenuOpen(false); }}>Manga de distribución</button>
        <button type="button" onClick={() => { onToolSelect('add-manga-empalme'); setMangaMenuOpen(false); }}>Manga de empalme</button>
      </div>}
      {operationsOpen && <div className="manga-tool-menu fiber-operations-menu" role="group" aria-label="Operaciones de fibra">
        <button type="button" onClick={() => { onToolSelect('fiber-operation-corte'); setOperationsOpen(false); }}><strong>Corte: seleccionar punto</strong><small>Ubica el punto sobre la fibra. El corte todavía no se guarda ni interrumpe la continuidad.</small></button>
        <button type="button" onClick={() => { onToolSelect('fiber-operation-sangrado'); setOperationsOpen(false); }}><strong>Sangrado: preparar manga</strong><small>Coloca una manga de empalme sobre la fibra. El sangrado con splitter aún no está disponible.</small></button>
        <button type="button" onClick={() => { onToolSelect('fiber-operation-integracion-auto'); setOperationsOpen(false); }}><strong>Integración automática en orden</strong><small>Distribuye los hilos por número y crea los splitters necesarios.</small></button>
        <button type="button" onClick={() => { onToolSelect('fiber-operation-integracion-manual'); setOperationsOpen(false); }}><strong>Integración manual</strong><small>Selecciona los hilos y puertos de los splitters.</small></button>
      </div>}
    </div>
  );
}
