import type { StyleSpecification } from 'maplibre-gl';

/** Available styles are kept outside React so their object references stay stable. */
export const BASE_MAP_IDS = ['openstreetmap', 'openfreemap-bright', 'openfreemap-dark', 'esri-satellite'] as const;
export type BaseMapId = (typeof BASE_MAP_IDS)[number];

export interface BaseMapOption {
  id: BaseMapId;
  label: string;
  detail: string;
  style: StyleSpecification | string;
}

const openStreetMapStyle: StyleSpecification = {
  version: 8,
  sources: { 'osm-tiles': { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '&copy; OpenStreetMap contributors' } },
  layers: [
    { id: 'osm-background', type: 'background', paint: { 'background-color': '#e8e6df' } },
    { id: 'osm-tiles-layer', type: 'raster', source: 'osm-tiles', paint: { 'raster-fade-duration': 150 } },
  ],
};

const esriSatelliteStyle: StyleSpecification = {
  version: 8,
  sources: { 'esri-world-imagery': { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community' } },
  layers: [
    { id: 'esri-background', type: 'background', paint: { 'background-color': '#8b9794' } },
    { id: 'esri-world-imagery-layer', type: 'raster', source: 'esri-world-imagery', paint: { 'raster-fade-duration': 150 } },
  ],
};

export const BASE_MAP_OPTIONS: readonly BaseMapOption[] = [
  { id: 'openstreetmap', label: 'OpenStreetMap estándar', detail: 'Calles y referencias comunitarias.', style: openStreetMapStyle },
  { id: 'openfreemap-bright', label: 'OpenFreeMap claro', detail: 'Mapa vectorial claro para planificar.', style: 'https://tiles.openfreemap.org/styles/bright' },
  { id: 'openfreemap-dark', label: 'OpenFreeMap oscuro', detail: 'Menos brillo para turnos nocturnos.', style: 'https://tiles.openfreemap.org/styles/dark' },
  { id: 'esri-satellite', label: 'Satélite (Esri)', detail: 'Imagen aérea para verificar trazados y postes.', style: esriSatelliteStyle },
];

export const DEFAULT_BASE_MAP: BaseMapId = 'openstreetmap';

export function isBaseMapId(value: unknown): value is BaseMapId {
  return typeof value === 'string' && (BASE_MAP_IDS as readonly string[]).includes(value);
}

export function baseMapStyle(id: BaseMapId): StyleSpecification | string {
  return BASE_MAP_OPTIONS.find((option) => option.id === id)?.style ?? openStreetMapStyle;
}
