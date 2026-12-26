import BoxSlackModal, { type BoxSlack } from './components/BoxSlackModal';
import { ClipboardCheck, Infinity as InfinityIcon } from 'lucide-react';
import AdministrationPage from './components/AdministrationPage';
import { useHistory } from './lib/useHistory';
import { useState, useEffect, useMemo, useRef } from 'react';
import Map, { NavigationControl, ScaleControl, Marker, Source, Layer } from 'react-map-gl/maplibre';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapPin, Activity, Settings, Server, LogOut, Users, ChevronDown, ChevronUp, Menu, X, LayoutDashboard, Upload, GripVertical } from 'lucide-react';
import { useDraggablePanel } from './lib/useDraggablePanel';
import { reserveTarget } from './lib/reserveSelection';
import { closestFiberPoint } from './lib/closestFiber';
import { MapToolbar } from './components/MapToolbar';
import { CreateNodeForm } from './components/CreateNodeForm';
import CutActionsMenu, { CutCableChoice } from './components/CutActionsMenu';
import { ElementPropertiesPanel } from './components/ElementPropertiesPanel';
import NodesPage from './components/NodesPage';
import ClientsPage from './components/ClientsPage';
import OperationsPage from './components/OperationsPage';
import PoleImportPage from './components/PoleImportPage';
import CableInspectorModal from './components/CableInspectorModal';
import CablePropertiesPanel from './components/CablePropertiesPanel';
import ConnectionsTableModal from './components/ConnectionsTableModal';
import SettingsPage, { type AppPreferences } from './components/SettingsPage';
import BoxEditorPage from './components/BoxEditorPage';
import TracePage from './components/TracePage';
import AuthGate from './components/AuthGate';
import ServerOfflineScreen from './components/ServerOfflineScreen';
import DismissibleAlert from './components/DismissibleAlert';
import DrawPanel from './components/DrawPanel';
import MapScaleIndicator from './components/MapScaleIndicator';
import MapLayerControl from './components/MapLayerControl';
import MapDirectionControl from './components/MapDirectionControl';
import { POLE_MIN_ZOOM } from './lib/mapZoom';
import { nearestPole } from './lib/poleSnap';
import { separateCableSegments } from './lib/cableSeparation';
import { buildCableMapData, cableIdFromMapFeatures, CABLE_LAYER_IDS } from './lib/mapCableData';
import { LatestMapRequest } from './lib/latestMapRequest';
import EditEntityModal from './components/EditEntityModal';
import { useAuth } from './context/AuthContext';
import { apiFetch, apiList, isConnectionError } from './lib/api';
import { DEFAULT_BASE_MAP, baseMapStyle, type BaseMapId } from './lib/baseMaps';
import {
  ELEMENT_COLORS,
  ELEMENT_LABELS,
  elementEditFields,
  elementEditValues,
  cableColor,
  CABLE_FIBER_COUNTS,
  FIBER_COLOR_BY_COUNT,
  defaultFiberColor,
  fiberCountLabel,
  MANGA_COLORS,
  MANGA_TYPES,
  MANGA_TYPE_LABELS,
  createElement,
  deleteElement,
  elementColor,
  fetchElements,
  readJson,
  updateElement,
  type ElementKind,
  type FiberRecord,
  type NetworkElement,
  type NewElementValues,
} from './lib/network';

import './App.css';

const TOOL_KIND: Record<string, ElementKind> = {
  'add-odf': 'ODF',
  'add-manga': 'MANGA',
  'add-manga-empalme': 'MANGA',
  'fiber-operation-sangrado': 'MANGA',
  'add-nap': 'NAP',
};

const DEFAULT_PREFERENCES: AppPreferences = {
  showLegend: false,
  showImportedPoles: true,
  confirmDestructiveActions: true,
  defaultBaseMap: DEFAULT_BASE_MAP,
};

interface RoutePoint {
  lat: number;
  lng: number;
  ref?: { type: ElementKind; id: string };
}

type CableSelection =
  | { id: string; view: 'properties'; preview?: string }
  | { id: string; view: 'inspector' };

// Fibra existente cuyo trazado se está modificando en el mapa.
interface PathEdit {
  cableId: string;
  code: string;
  color: string;
  points: { lat: number; lng: number }[];
  // Trazado original, para poder descartar los cambios sin salir del modo de edición.
  original: { lat: number; lng: number }[];
}

const TRACE_RULE = 'Cada punto de la fibra va sobre un poste (o en el centro de un ODF, una manga o una caja NAP).';
const NAP_RULE = 'Una caja NAP va sobre un poste.';

// Radio (en píxeles) dentro del cual un clic se "imanta" al centro de un dispositivo.
const SNAP_RADIUS_PX = 14;

interface ImportedPole {
  id: string;
  code: string;
  name: string | null;
  latitude: string | number;
  longitude: string | number;
}

interface CutMarker {
  id: string;
  cableId: string;
  cableCode: string;
  otherCableId: string;
  otherCableCode: string;
  latitude: number;
  longitude: number;
  existingMangaId: string | null;
  inferred: boolean;
}

// Cada tipo se distingue por forma y color, no solo por color (mejor para daltonismo).
function markerShape(el: NetworkElement): React.CSSProperties {
  const base: React.CSSProperties = { border: '2px solid white', boxShadow: '0 0 0 1px rgba(0,0,0,0.6)' };
  switch (el.kind) {
    case 'ODF':
      return { ...base, width: 16, height: 16, borderRadius: 2 };
    case 'MANGA':
      return { ...base, width: 14, height: 14, borderRadius: '50%' };
    case 'NAP':
      return { ...base, width: 18, height: 12, borderRadius: 4 };
  }
}

function App() {
  const { user, canEdit, loading, logout, serverOffline, retryConnection } = useAuth();
  const [slackBox, setSlackBox] = useState<NetworkElement | null>(null);
  const [slackPole, setSlackPole] = useState<ImportedPole | null>(null);
  const [poleSlacks, setPoleSlacks] = useState<ImportedPole[]>([]);
  const [cutMarkers, setCutMarkers] = useState<CutMarker[]>([]);
  const [repairMarker, setRepairMarker] = useState<CutMarker | null>(null);
  const [boxSlacks, setBoxSlacks] = useState<BoxSlack[]>([]);
  const slackRequest = useRef(0);
  const cutMarkerRequest = useRef(0);
  const [activeTab, setActiveTab] = useState('map');
  const [activeTool, setActiveTool] = useState('select');
  const [mapClickCoord, setMapClickCoord] = useState<{lng: number, lat: number, x: number, y: number, cableId?: string} | null>(null);
  const [cutPoint, setCutPoint] = useState<{ cableId: string; code: string; lat: number; lng: number; deviceId?: string; deviceType?: ElementKind } | null>(null);
  const [cutCandidates, setCutCandidates] = useState<{ lat: number; lng: number; code: string; deviceId: string; deviceType: ElementKind; cables: FiberRecord[] } | null>(null);
  const [cutPreparingManga, setCutPreparingManga] = useState(false);
  const [cutBusy, setCutBusy] = useState(false);
  const [selectedElement, setSelectedElement] = useState<NetworkElement | null>(null);
  const [selectedCable, setSelectedCable] = useState<CableSelection | null>(null);
  const [connectionsTableTarget, setConnectionsTableTarget] = useState<{ kind: ElementKind; id: string; integrationMode?: 'auto' | 'manual'; sangrado?: boolean } | null>(null);
  const [editingElement, setEditingElement] = useState<NetworkElement | null>(null);
  const [preloadBoxId, setPreloadBoxId] = useState<string | null>(null);
  const [preloadKind, setPreloadKind] = useState<ElementKind | null>(null);
  const [preloadFiberId, setPreloadFiberId] = useState<string | null>(null);
  // Último dispositivo abierto en el Editor de Conexiones o en Trazabilidad, para volver a él.
  const [workDevice, setWorkDevice] = useState<{ id: string; kind: ElementKind } | null>(null);
  const [elements, setElements] = useState<NetworkElement[]>([]);
  const [poles, setPoles] = useState<ImportedPole[]>([]);
  const [cables, setCables] = useState<FiberRecord[]>([]);
  const [integrationCandidates, setIntegrationCandidates] = useState<Array<{ id: string; code: string }>>([]);
  const cableHistory = useHistory<RoutePoint[]>([]);
  const { value: cablePoints, set: setCablePoints } = cableHistory;
  const [cableCursor, setCableCursor] = useState<{ lat: number; lng: number } | null>(null);
  // Poste o dispositivo al que se imantaría un clic en este momento (se dibuja como un anillo).
  const [snapHover, setSnapHover] = useState<{ lat: number; lng: number } | null>(null);
  // Aviso al hacer un clic que las reglas de los postes no permiten.
  const [mapHint, setMapHint] = useState<string | null>(null);
  const [fiberCount, setFiberCount] = useState(12);
  // Los trazados nuevos empiezan con el color estándar de su capacidad.
  const fiberColor = defaultFiberColor(fiberCount);
  const pathHistory = useHistory<PathEdit | null>(null);
  const { value: pathEdit, set: setPathEdit } = pathHistory;
  const [pathError, setPathError] = useState<string | null>(null);
  const [savingRoute, setSavingRoute] = useState(false);
  // El servidor dejó de responder mientras se usaba la app: se avisa y se reintenta solo.
  const [connectionLost, setConnectionLost] = useState(false);
  const [connectionNoticeClosed, setConnectionNoticeClosed] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const legendDrag = useDraggablePanel('fibermap.infrastructureLegend.position', true);
  const [preferences, setPreferences] = useState<AppPreferences>(DEFAULT_PREFERENCES);
  const [activeBaseMap, setActiveBaseMap] = useState<BaseMapId>(DEFAULT_BASE_MAP);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const hasCenteredOnData = useRef(false);
  const mapRef = useRef<maplibregl.Map | null>(null);
  // MapLibre pans with the left button by default. During a fiber trace we disable that
  // default and keep this tiny right-button pan state so the interaction is inverted:
  // left click plants points, right-drag moves the map.
  const rightPanRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  // Posición de un vértice antes de arrastrarlo, para devolverlo ahí si se suelta lejos de un poste.
  const pathDragOrigin = useRef<{ lat: number; lng: number } | null>(null);

  const isReserving = activeTool === 'reserve';
  const isTracing = activeTool === 'add-cable';
  const isIntegrating = activeTool.startsWith('fiber-operation-integracion-');
  const separatedCables = useMemo(() => separateCableSegments([
    ...cables.filter(cable => cable.path?.length >= 2).map(cable => ({ id: cable.id, path: cable.path })),
    ...(isTracing && cablePoints.length >= 2 ? [{ id: '__draft__', path: cablePoints }] : []),
  ]), [cables, cablePoints, isTracing]);
  const cableMapData = useMemo(() => buildCableMapData(cables, separatedCables), [cables, separatedCables]);
  const placingKind = TOOL_KIND[activeTool] ?? null;
  // Con estas herramientas los clics se imantan a los postes, así que se dibujan aunque estén ocultos en Ajustes.
  const snappingPoles = isTracing || isReserving || isIntegrating || !!pathEdit || placingKind === 'NAP' || placingKind === 'MANGA';

  useEffect(() => {
    if (!isTracing) {
      setCableCursor(null);
    }
  }, [isTracing]);

  // Al cambiar de herramienta desaparecen el anillo de imán y el aviso del clic anterior.
  useEffect(() => {
    setMapHint(null);
    setSnapHover(null);
  }, [activeTool, pathEdit === null]);

  const noteFailure = (label: string, error: unknown) => {
    if (isConnectionError(error)) setConnectionLost(true);
    else console.error(`Error fetching ${label}:`, error);
  };

  const fetchSlacks = async () => {
    const request = ++slackRequest.current;
    try {
      const [records, poleRecords] = await Promise.all([apiList<BoxSlack>('/boxes/slacks', 'No se pudieron cargar las reservas'), apiList<ImportedPole>('/poles/slacks', 'No se pudieron cargar las reservas de postes')]);
      if (request === slackRequest.current) { setBoxSlacks(records); setPoleSlacks(poleRecords); }
    } catch (error) { noteFailure('cable reserves', error); }
  };

  const fetchNetwork = async () => {
    try {
      setElements(await fetchElements());
      void fetchSlacks();
      setConnectionLost(false);
      setConnectionNoticeClosed(false);
    } catch (error) {
      noteFailure('network elements', error);
    }
  };

  const fetchCables = async () => {
    try {
      setCables(await apiList<FiberRecord>('/cables', 'No se pudieron cargar las fibras'));
      void fetchSlacks();
      void fetchCutMarkers();
      setConnectionLost(false);
    } catch (error) {
      noteFailure('cables', error);
    }
  };

  const fetchCutMarkers = async () => {
    const request = ++cutMarkerRequest.current;
    try { const markers = await apiList<CutMarker>('/cables/cut-markers', 'No se pudieron cargar las marcas de corte'); if (request === cutMarkerRequest.current) setCutMarkers(markers); }
    catch (error) { noteFailure('cut markers', error); }
  };

  // Los postes importados pueden ser cientos de miles: solo se piden los de la zona visible (con un
  // margen) y únicamente a un zoom en el que se distinguen, en vez de descargarlos todos.
  const poleRequest = useRef(new LatestMapRequest());
  const fetchPoles = async () => {
    const controller = poleRequest.current.start();
    const map = mapRef.current;
    if (!map) return;
    if (map.getZoom() < POLE_MIN_ZOOM) {
      setPoles([]);
      return;
    }
    const bounds = map.getBounds();
    const padLng = (bounds.getEast() - bounds.getWest()) * 0.25;
    const padLat = (bounds.getNorth() - bounds.getSouth()) * 0.25;
    const params = new URLSearchParams({
      west: String(bounds.getWest() - padLng),
      south: String(bounds.getSouth() - padLat),
      east: String(bounds.getEast() + padLng),
      north: String(bounds.getNorth() + padLat),
      limit: '30000',
    });
    try {
      const response = await apiFetch(`/poles?${params}`, { signal: controller.signal });
      const records = await readJson(response, 'No se pudieron cargar los postes');
      if (poleRequest.current.isCurrent(controller)) setPoles(Array.isArray(records) ? records : []);
    } catch (error) {
      if (!controller.signal.aborted) noteFailure('poles', error);
    }
  };

  // Al mover o hacer zoom se vuelve a pedir la zona visible, esperando a que el usuario se detenga.
  const poleFetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const schedulePoleFetch = () => {
    if (poleFetchTimer.current) clearTimeout(poleFetchTimer.current);
    poleRequest.current.cancel();
    poleFetchTimer.current = setTimeout(fetchPoles, 350);
  };
  useEffect(() => () => {
    if (poleFetchTimer.current) clearTimeout(poleFetchTimer.current);
    poleRequest.current.cancel();
  }, []);

  // Coordenadas numéricas de los postes cargados, para imantar los clics sin convertir texto cada vez.
  const poleIndex = useMemo(
    () => poles.map((pole) => ({ id: pole.id, lat: Number(pole.latitude), lng: Number(pole.longitude), code: pole.code })),
    [poles],
  );

  const poleGeoJson = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: poleIndex.map((pole) => ({
        type: 'Feature' as const,
        properties: { code: pole.code },
        geometry: { type: 'Point' as const, coordinates: [pole.lng, pole.lat] },
      })),
    }),
    [poleIndex],
  );

  const refreshMapData = () => {
    fetchNetwork();
    fetchCables();
    fetchPoles();
  };

  // Refresh markers whenever the user comes back to the map, so anything created from
  // el editor de conexiones or the map itself shows up without a full reload.
  useEffect(() => {
    if (user && activeTab === 'map') {
      refreshMapData();
    }
  }, [user, activeTab]);

  // Mientras no haya conexión se reintenta cada pocos segundos hasta que el servidor responda.
  useEffect(() => {
    if (!user || !connectionLost) return;
    const timer = setInterval(() => refreshMapData(), 6000);
    return () => clearInterval(timer);
  }, [user, connectionLost]);

  // Settings are per user, so the map restores the same working view after a new
  // session instead of only keeping controls in this browser tab.
  useEffect(() => {
    if (!user) return;
    apiFetch('/auth/preferences')
      .then(async (response) => {
        if (!response.ok) throw new Error('No se pudieron cargar los ajustes');
        return response.json();
      })
      .then((saved: AppPreferences) => {
        const next = { ...DEFAULT_PREFERENCES, ...saved };
        setPreferences(next);
        setActiveBaseMap(next.defaultBaseMap);
        setLegendOpen(next.showLegend);
      })
      .catch((error) => console.error('Error fetching preferences:', error));
  }, [user]);

  const flyToLocation = (lng: number, lat: number) => {
    setActiveTab('map');
    if (mapRef.current) {
      mapRef.current.flyTo({ center: [lng, lat], zoom: 17 });
    }
  };

  // Center the map on the real network instead of always snapping back to the hardcoded
  // default whenever the map tab remounts.
  useEffect(() => {
    if (!mapLoaded || hasCenteredOnData.current || !mapRef.current || elements.length === 0) return;
    const located = [
      ...elements.map((el) => ({ lat: el.lat, lng: el.lng })),
    ].filter((el) => Number.isFinite(el.lat) && Number.isFinite(el.lng));
    if (located.length === 0) return;
    hasCenteredOnData.current = true;
    const avgLng = located.reduce((sum, el) => sum + el.lng, 0) / located.length;
    const avgLat = located.reduce((sum, el) => sum + el.lat, 0) / located.length;
    mapRef.current.jumpTo({ center: [avgLng, avgLat], zoom: 15 });
  }, [elements, mapLoaded]);

  // Cuando el mapa termina de cargar se piden los postes de la zona que muestra.
  useEffect(() => {
    if (mapLoaded) fetchPoles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapLoaded]);

  // Escape should back the user out of whatever overlay is currently open, one step at a
  // time: an in-progress fiber trace first, then the map-click "add element" popup, then
  // the selected-element details panel — so a keyboard-only user always has a way out.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (cutBusy) return;
      if (pathEdit) {
        pathHistory.reset(null);
        setPathError(null);
      } else if (activeTool === 'reserve' || activeTool === 'fiber-operation-corte' || (activeTool.startsWith('fiber-operation-integracion-') && !mapClickCoord) || (activeTool === 'fiber-operation-sangrado' && !mapClickCoord)) {
        setCutPoint(null);
        setCutCandidates(null);
        setActiveTool('select');
      } else if (activeTool === 'add-cable') {
        cableHistory.reset([]);
        setCableCursor(null);
        setActiveTool('select');
      } else if (mapClickCoord) {
        setMapClickCoord(null);
      } else if (selectedElement) {
        setSelectedElement(null);
      } else if (selectedCable?.view === 'properties') {
        setSelectedCable(null);
      } else if (sidebarOpen) {
        setSidebarOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [activeTool, mapClickCoord, selectedElement, selectedCable, sidebarOpen, pathEdit, cutBusy]);

  useEffect(() => {
    if (!user) return;
    const onHistoryKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (savingRoute || (!isTracing && !pathEdit) || target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      const history = pathEdit ? pathHistory : cableHistory;
      if (key === 'y' || event.shiftKey) history.redo(); else history.undo();
      setPathError(null);
      setMapHint(null);
      setCableCursor(null);
    };
    window.addEventListener('keydown', onHistoryKey);
    return () => window.removeEventListener('keydown', onHistoryKey);
  });

  if (serverOffline && !user) {
    return <ServerOfflineScreen onRetry={retryConnection} />;
  }

  if (loading) {
    return <div className="app-loading">Cargando...</div>;
  }

  if (!user) {
    return <AuthGate />;
  }

  const propertiesCable = selectedCable?.view === 'properties' ? cables.find(c => c.id === selectedCable.id) : undefined;
  const previewColor = canEdit && selectedCable?.view === 'properties' ? selectedCable.preview : undefined;

  const addCablePoint = (point: RoutePoint) => {
    if (savingRoute) return;
    setCablePoints((prev) => [...prev, point]);
  };

  // Devuelve el dispositivo cuyo centro está a pocos píxeles de la posición dada. Así un clic
  // "cerca" de una caja queda exactamente en su centro, que es lo que conecta la fibra.
  const snapToElement = (lat: number, lng: number): NetworkElement | null => {
    const map = mapRef.current;
    if (!map) return null;
    const target = map.project([lng, lat]);
    let best: { element: NetworkElement; distance: number } | null = null;
    for (const element of elements) {
      const pos = map.project([element.lng, element.lat]);
      const distance = Math.hypot(pos.x - target.x, pos.y - target.y);
      if (distance <= SNAP_RADIUS_PX && (!best || distance < best.distance)) best = { element, distance };
    }
    return best?.element ?? null;
  };

  const snapToPole = (lat: number, lng: number) => {
    const map = mapRef.current;
    if (!map) return null;
    return nearestPole(poleIndex, map.project([lng, lat]), SNAP_RADIUS_PX, map);
  };

  // Cada punto de la fibra va sobre un poste o en el centro de un dispositivo: si el clic no cae cerca
  // de ninguno de los dos devuelve null y el punto no se coloca.
  const routePointAt = (lat: number, lng: number): RoutePoint | null => {
    const near = snapToElement(lat, lng);
    if (near) return { lat: near.lat, lng: near.lng, ref: { type: near.kind, id: near.id } };
    const pole = snapToPole(lat, lng);
    return pole ? { lat: pole.lat, lng: pole.lng } : null;
  };

  // Explica por qué no se colocó el punto: o faltan los postes (zoom lejano) o el clic cayó fuera de uno.
  const poleHint = (rule: string) =>
    (mapRef.current?.getZoom() ?? 0) < POLE_MIN_ZOOM
      ? `Acércate hasta ver los postes (zoom ${POLE_MIN_ZOOM} o más). ${rule}`
     : `No se pudo colocar el punto de fibra. Acércate al mapa y selecciona un poste visible o el centro de un ODF, una manga o una caja NAP. ${rule}`;

  // Distancia en píxeles de un punto a un segmento, para saber si el clic cayó sobre la línea.
  const distanceToSegmentPx = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };

  const startPathEdit = (cableId: string) => {
    const cable = cables.find((c) => c.id === cableId);
    if (!cable || cable.path.length < 2) return;
    setSelectedCable(null);
    setSelectedElement(null);
    setMapClickCoord(null);
    setCutPoint(null);
    setCutCandidates(null);
    setIntegrationCandidates([]);
    setActiveTool('select');
    setPathError(null);
    const original = cable.path.map(({ lat, lng }) => ({ lat, lng }));
    pathHistory.reset({ cableId, code: cable.code, color: cableColor(cable), points: original, original });
  };

  const cancelPathEdit = () => {
    if (savingRoute) return;
    pathHistory.reset(null);
    setPathError(null);
  };

  const restorePathEdit = () => {
    if (savingRoute) return;
    setPathEdit((prev) => (prev ? { ...prev, points: prev.original.map((p) => ({ ...p })) } : prev));
    setPathError(null);
  };

  // Elimina por completo la fibra que se está modificando.
  const deletePathCable = async () => {
    if (!pathEdit) return;
    if (preferences.confirmDestructiveActions && !window.confirm(`¿Eliminar la fibra ${pathEdit.code}? Se quitará del mapa junto con sus conexiones con dispositivos.`)) return;
    try {
      await readJson(await apiFetch(`/cables/${pathEdit.cableId}`, { method: 'DELETE' }), 'No se pudo eliminar la fibra');
      pathHistory.reset(null);
      setPathError(null);
      fetchCables();
    } catch (error) {
      setPathError(error instanceof Error ? error.message : 'No se pudo eliminar la fibra');
    }
  };

  // Borra todo el trazado en curso para empezar de nuevo sin salir de la herramienta.
  const handleClearCable = () => {
    if (savingRoute) return;
    setCablePoints([]);
    setCableCursor(null);
  };

  const movePathPoint = (index: number, lat: number, lng: number) => {
    if (savingRoute) return;
    setPathEdit((prev) => (prev ? { ...prev, points: prev.points.map((p, i) => (i === index ? { lat, lng } : p)) } : prev));
  };

  const removePathPoint = (index: number) => {
    if (savingRoute) return;
    setPathEdit((prev) => (prev && prev.points.length > 2 ? { ...prev, points: prev.points.filter((_, i) => i !== index) } : prev));
  };

  // Clic sobre la línea (a menos de unos píxeles): agrega un punto de giro en ese tramo.
  const insertPathPoint = (lat: number, lng: number) => {
    if (savingRoute) return;
    const map = mapRef.current;
    if (!map || !pathEdit) return;
    const click = map.project([lng, lat]);
    let best = { index: -1, distance: Infinity };
    for (let i = 0; i < pathEdit.points.length - 1; i += 1) {
      const a = map.project([pathEdit.points[i].lng, pathEdit.points[i].lat]);
      const b = map.project([pathEdit.points[i + 1].lng, pathEdit.points[i + 1].lat]);
      const distance = distanceToSegmentPx(click, a, b);
      if (distance < best.distance) best = { index: i, distance };
    }
    if (best.index < 0 || best.distance > SNAP_RADIUS_PX) return;
    const point = routePointAt(lat, lng);
    if (!point) {
      setMapHint(poleHint(TRACE_RULE));
      return;
    }
    setPathEdit({
      ...pathEdit,
      points: [...pathEdit.points.slice(0, best.index + 1), { lat: point.lat, lng: point.lng }, ...pathEdit.points.slice(best.index + 1)],
    });
  };

  const validateRoute = (points: { lat: number; lng: number }[]) => {
    if (points.length < 2) return 'Agrega al menos dos puntos para trazar la fibra.';
    if (points.some(p => !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180)) return 'El trazado contiene coordenadas inválidas.';
    if (points.some((p, i) => i > 0 && p.lat === points[i - 1].lat && p.lng === points[i - 1].lng)) return 'Hay puntos consecutivos repetidos. Mueve o elimina el punto duplicado.';
    if (!elements.some(e => Math.abs(e.lat - points[0].lat) < 0.000018 && Math.abs(e.lng - points[0].lng) < 0.000018)) return 'La fibra debe empezar en el centro de un ODF, una manga o una NAP.';
    return null;
  };

  const savePathEdit = async () => {
    if (!pathEdit || savingRoute) return;
    const error = validateRoute(pathEdit.points);
    if (error) { setPathError(error); return; }
    setSavingRoute(true);
    setPathError(null);
    try {
      const res = await apiFetch(`/cables/${pathEdit.cableId}`, {
        method: 'PATCH',
        body: JSON.stringify({ points: pathEdit.points }),
      });
      await readJson(res, 'No se pudo guardar el nuevo trazado');
      const cableId = pathEdit.cableId;
      pathHistory.reset(null);
      await fetchCables();
      // Se muestra el inspector para revisar a qué dispositivos quedó conectada tras el cambio.
      setSelectedCable({ id: cableId, view: 'inspector' });
    } catch (error) {
      setPathError(error instanceof Error ? error.message : 'No se pudo guardar el nuevo trazado');
    } finally {
      setSavingRoute(false);
    }
  };

  const selectMapTool = (tool: string) => {
    if (savingRoute || cutBusy) return;
    setMapClickCoord(null);
    setCutPoint(null);
    setCutCandidates(null);
    setCutPreparingManga(false);
    setRepairMarker(null);
    setIntegrationCandidates([]);
    setSelectedElement(null);
    setSelectedCable(null);
    setMapHint(null);
    setSnapHover(null);
    pathHistory.reset(null);
    setPathError(null);
    cableHistory.reset([]);
    setCableCursor(null);
    setActiveTool(tool === 'reserve' && isReserving ? 'select' : tool);
  };

  const handleMapClick = (e: any) => {
    if (cutBusy) return;
    if (isReserving) {
      const match = mapRef.current && nearestPole(poleIndex, e.point, SNAP_RADIUS_PX, mapRef.current);
      const pole = match && poles.find(item => item.id === match.id);
      if (pole) { setSlackPole(pole); setActiveTool('select'); setMapHint(null); }
      else setMapHint('Selecciona un poste, caja NAP o manga para gestionar la reserva.');
      return;
    }
    // In trace mode the primary mouse button is the drawing action. Dragging with it is
    // disabled on the map, so a confirmed click can never accidentally pan the route.
    if (isTracing) {
      const point = routePointAt(e.lngLat.lat, e.lngLat.lng);
      if (!point) {
        setMapHint(poleHint(TRACE_RULE));
      } else if (cablePoints.length === 0 && !point.ref) {
        setMapHint('La fibra empieza en el centro de un ODF, una manga o una caja NAP. Haz el primer clic sobre uno de ellos.');
      } else {
        setMapHint(null);
        addCablePoint(point);
      }
      return;
    }

    if (pathEdit) {
      insertPathPoint(e.lngLat.lat, e.lngLat.lng);
      return;
    }

    const cableId = cableIdFromMapFeatures(e.features);
    if (activeTool === 'fiber-operation-corte') {
      const cable = cables.find(item => item.id === cableId);
      const map = mapRef.current;
      if (!cable || !map || cable.path.length < 2) { setMapHint('Haz clic sobre el trazado de una fibra para seleccionar el punto.'); return; }
      let closest: { lat: number; lng: number; distance: number } | null = null;
      for (let i = 0; i < cable.path.length - 1; i++) {
        const a = map.project([cable.path[i].lng, cable.path[i].lat]);
        const b = map.project([cable.path[i + 1].lng, cable.path[i + 1].lat]);
        const dx = b.x - a.x, dy = b.y - a.y;
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared ? Math.max(0, Math.min(1, ((e.point.x - a.x) * dx + (e.point.y - a.y) * dy) / lengthSquared)) : 0;
        const distance = Math.hypot(e.point.x - (a.x + t * dx), e.point.y - (a.y + t * dy));
        if (!closest || distance < closest.distance) {
          const projected = map.unproject([a.x + t * dx, a.y + t * dy]);
          closest = { lat: projected.lat, lng: projected.lng, distance };
        }
      }
      if (closest) { setCutCandidates(null); setCutPoint({ cableId: cable.id, code: cable.code, lat: closest.lat, lng: closest.lng }); setMapHint(null); }
      return;
    }
    if (isIntegrating) {
      const cable = cables.find(item => item.id === cableId);
      const clicked = { lat: e.lngLat.lat as number, lng: e.lngLat.lng as number };
      const closest = cable && closestFiberPoint(clicked, cable.path);
      const pole = !cable ? snapToPole(clicked.lat, clicked.lng) : null;
      if (!closest && !pole) { setMapHint('Selecciona una manga existente, una fibra o un poste para crear una manga.'); return; }
      const point = closest?.point ?? pole!;
      setIntegrationCandidates(cable ? cables.filter(item => item.id !== cable.id && (!item.projectId || !cable.projectId || item.projectId === cable.projectId) && (closestFiberPoint(point, item.path)?.distance ?? Infinity) <= 1.8).map(item => ({ id: item.id, code: item.code })) : []);
      const screen = mapRef.current?.project([point.lng, point.lat]) ?? e.point;
      setMapHint(null);
      setMapClickCoord({ ...point, x: screen.x, y: screen.y, cableId: cable?.id });
      return;
    }
    if (activeTool === 'fiber-operation-sangrado' && !cableId) {
      setMapHint('Selecciona un tramo de fibra para colocar la manga de distribución.');
      return;
    }
    if (cableId && !placingKind) {
      setSelectedElement(null);
      if (cableId !== propertiesCable?.id) setSelectedCable({ id: cableId, view: 'properties' });
      return;
    }

    if (placingKind) {
      let { lat, lng } = e.lngLat as { lat: number; lng: number };
      // El tipo de manga se elige en el formulario. Si no hay un poste cercano, el servidor valida
      // que se trate de una manga de empalme antes de guardar la ubicación.
      if (placingKind !== 'ODF' && !((activeTool === 'add-manga-empalme' || activeTool === 'fiber-operation-sangrado') && cableId)) {
        const pole = snapToPole(lat, lng);
        if (pole) {
          lat = pole.lat;
          lng = pole.lng;
        } else if (placingKind === 'NAP') {
          setMapHint(poleHint(NAP_RULE));
          return;
        }
      }
      setMapHint(null);
      const screen = mapRef.current?.project([lng, lat]) ?? e.point;
      setMapClickCoord({ lng, lat, x: screen.x, y: screen.y, cableId: activeTool === 'add-manga-empalme' || activeTool === 'fiber-operation-sangrado' ? cableId : undefined });
    } else if (activeTool === 'select') {
      setMapClickCoord(null);
      setSelectedCable(null);
    }
  };

  const handleMapContextMenu = (e: any) => {
    // Right click never adds a point. Prevent the browser menu while tracing because the
    // same button is reserved for moving the map with a drag.
    if (isTracing) {
      e.preventDefault?.();
      e.originalEvent?.preventDefault?.();
    }
  };

  const handleMapMouseDown = (e: any) => {
    if (!isTracing || e.originalEvent?.button !== 2) return;
    e.preventDefault?.();
    e.originalEvent?.preventDefault?.();
    rightPanRef.current = { active: true, x: e.point.x, y: e.point.y };
  };

  const handleMapMouseUp = (e: any) => {
    if (e.originalEvent?.button === 2) rightPanRef.current.active = false;
  };

  const handleMapMouseMove = (e: any) => {
    if (!snappingPoles) return;
    if (isTracing && rightPanRef.current.active) {
      const deltaX = rightPanRef.current.x - e.point.x;
      // Screen Y grows downward while geographic map movement feels natural upward;
      // invert only this axis so a right-drag follows the user's hand vertically.
      const deltaY = rightPanRef.current.y - e.point.y;
      mapRef.current?.panBy([deltaX, deltaY], { animate: false });
      rightPanRef.current = { active: true, x: e.point.x, y: e.point.y };
      return;
    }
    const { lat, lng } = e.lngLat as { lat: number; lng: number };
    // Trazando o modificando: poste o dispositivo. Colocando una NAP o una manga: solo postes.
    const target = isTracing || pathEdit ? routePointAt(lat, lng) : snapToPole(lat, lng);
    const same = (prev: { lat: number; lng: number } | null) => (target && prev && prev.lat === target.lat && prev.lng === target.lng) || (!target && !prev);
    setSnapHover((prev) => (same(prev) ? prev : target ? { lat: target.lat, lng: target.lng } : null));
    if (isTracing && cablePoints.length > 0) {
      setCableCursor(target ? { lat: target.lat, lng: target.lng } : { lat, lng });
    }
  };

  const handleUndoCablePoint = () => {
    cableHistory.undo();
  };

  const handleCancelCable = () => {
    if (savingRoute) return;
    cableHistory.reset([]);
    setCableCursor(null);
    setActiveTool('select');
  };

  const handleFinishRoute = async () => {
    if (savingRoute) return;
    const error = validateRoute(cablePoints);
    if (error) { setMapHint(error); return; }
    setSavingRoute(true);
    try {
      const res = await apiFetch('/cables', {
        method: 'POST',
        body: JSON.stringify({
          fiberCount,
          points: cablePoints.map(({ lat, lng }) => ({ lat, lng })),
        }),
      });
      const created = await readJson(res, 'No se pudo guardar la fibra');
      cableHistory.reset([]);
      setCableCursor(null);
      setActiveTool('select');
      await fetchCables();
      // El backend conecta la fibra a cada dispositivo que atraviesa; se muestra el resultado.
      setSelectedCable({ id: created.id, view: 'inspector' });
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo guardar la fibra');
    } finally {
      setSavingRoute(false);
    }
  };

  const handleSaveNode = async (values: NewElementValues) => {
    const kind = isIntegrating ? 'MANGA' : placingKind;
    if (!mapClickCoord || !kind) return;
    // Errors propagate to the form, which shows them inline next to the fields.
    const created = await createElement(kind, values);
    if (repairMarker) { setConnectionsTableTarget({ kind: 'MANGA', id: created.id }); setRepairMarker(null); }
    if (cutPreparingManga) { setCutPreparingManga(false); setCutPoint(null); }
    if (activeTool === 'fiber-operation-sangrado') setConnectionsTableTarget({ kind: 'MANGA', id: created.id, sangrado: true });
    if (isIntegrating) setConnectionsTableTarget({ kind: 'MANGA', id: created.id, integrationMode: activeTool.endsWith('-auto') ? 'auto' : 'manual' });
    setSelectedElement(created);
    setMapClickCoord(null);
    setActiveTool('select');
    refreshMapData();
  };

  const handleDeleteElement = async (element: NetworkElement) => {
    if (preferences.confirmDestructiveActions && !window.confirm(`¿Eliminar "${element.name || element.code}"?`)) return;
    try {
      await deleteElement(element);
      setSelectedElement(null);
      refreshMapData();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo eliminar el elemento');
    }
  };

  const handleUpdateElement = async (values: Record<string, any>) => {
    if (!editingElement) return;
    const updated = await updateElement(editingElement, values);
    setEditingElement(null);
    setSelectedElement(updated);
    refreshMapData();
  };

  const openTrace = (kind: ElementKind, id: string, fiberId: string | null = null) => {
    setPreloadBoxId(id);
    setPreloadKind(kind);
    setPreloadFiberId(fiberId);
    setConnectionsTableTarget(null);
    setActiveTab('trace');
  };

  // On narrow screens the sidebar is an off-canvas drawer; picking a section should close
  // it automatically so the user immediately sees the content instead of an empty drawer.
  const handleSelectTab = (tab: string) => {
    // El Editor de Conexiones y Trazabilidad se abren con el elemento elegido en el mapa o, si no hay
    // ninguno, con el último que se usó en cualquiera de las dos secciones.
    if (tab !== activeTab && (tab === 'box-editor' || tab === 'trace')) {
      const fits = (kind: ElementKind) => tab === 'trace' || kind !== 'ODF';
      const device = selectedElement && fits(selectedElement.kind)
        ? { id: selectedElement.id, kind: selectedElement.kind }
        : workDevice && fits(workDevice.kind) ? workDevice : null;
      if (device) {
        setPreloadBoxId(device.id);
        setPreloadKind(device.kind);
      }
    }
    setActiveTab(tab);
    setSidebarOpen(false);
  };

  // Dispositivos por cuyo centro va pasando el trazado (sin repetir, en orden).
  const traceConnections = cablePoints
    .map((p) => p.ref)
    .filter((ref, index, all): ref is NonNullable<typeof ref> => !!ref && all.findIndex((r) => r?.id === ref.id) === index);

  return (
    <div className="app-container">
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <button
        type="button"
        className="mobile-menu-toggle icon-button"
        onClick={() => setSidebarOpen((prev) => !prev)}
        aria-label={sidebarOpen ? 'Cerrar menú' : 'Abrir menú'}
        aria-expanded={sidebarOpen}
        aria-controls="app-sidebar"
      >
        {sidebarOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
      </button>

      {/* Sidebar */}
      <aside id="app-sidebar" className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <div className="logo-container">
            <Activity className="logo-icon" aria-hidden="true" />
            <span className="logo-text">FiberMap</span>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Secciones principales">
          <button
            className={`nav-item ${activeTab === 'operations' ? 'active' : ''}`}
            onClick={() => handleSelectTab('operations')}
            aria-current={activeTab === 'operations' ? 'page' : undefined}
          >
            <LayoutDashboard className="nav-icon" aria-hidden="true" />
            <span>Operaciones</span>
          </button>
          <button
            className={`nav-item ${activeTab === 'map' ? 'active' : ''}`}
            onClick={() => handleSelectTab('map')}
            aria-current={activeTab === 'map' ? 'page' : undefined}
          >
            <MapPin className="nav-icon" aria-hidden="true" />
            <span>Mapa FTTH</span>
          </button>
          {canEdit && <button
            className={`nav-item ${activeTab === 'pole-import' ? 'active' : ''}`}
            onClick={() => handleSelectTab('pole-import')}
            aria-current={activeTab === 'pole-import' ? 'page' : undefined}
          >
            <Upload className="nav-icon" aria-hidden="true" />
            <span>Importar postes KMZ</span>
          </button>}
          <button
            className={`nav-item ${activeTab === 'nodes' ? 'active' : ''}`}
            onClick={() => handleSelectTab('nodes')}
            aria-current={activeTab === 'nodes' ? 'page' : undefined}
          >
            <Server className="nav-icon" aria-hidden="true" />
            <span>Elementos de Red</span>
          </button>
          <button
            className={`nav-item ${activeTab === 'clients' ? 'active' : ''}`}
            onClick={() => handleSelectTab('clients')}
            aria-current={activeTab === 'clients' ? 'page' : undefined}
          >
            <Users className="nav-icon" aria-hidden="true" />
            <span>Clientes</span>
          </button>
          <button
            className={`nav-item ${activeTab === 'administration' ? 'active' : ''}`}
            onClick={() => handleSelectTab('administration')}
            aria-current={activeTab === 'administration' ? 'page' : undefined}
          >
            <ClipboardCheck className="nav-icon" aria-hidden="true" />
            <span>Administración</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <span className="sidebar-user-email">{user.email}</span>
            <span className="sidebar-user-roles">{user.roles.join(', ')}</span>
          </div>
          <button
            className={`nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => handleSelectTab('settings')}
            aria-current={activeTab === 'settings' ? 'page' : undefined}
          >
            <Settings className="nav-icon" aria-hidden="true" />
            <span>Ajustes</span>
          </button>
          <button className="nav-item" onClick={logout}>
            <LogOut className="nav-icon" aria-hidden="true" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">
        {connectionLost && !connectionNoticeClosed && (
          <DismissibleAlert className="connection-banner" onClose={() => setConnectionNoticeClosed(true)}>
            Sin conexión con el servidor. Reintentando automáticamente...{' '}
            <button type="button" onClick={refreshMapData}>Reintentar ahora</button>
          </DismissibleAlert>
        )}
        {activeTab === 'operations' && (
          <OperationsPage onNavigate={handleSelectTab} />
        )}
        <div className="map-wrapper" style={{ display: activeTab === 'map' ? 'block' : 'none' }}>
            <Map
              mapLib={maplibregl}
              ref={(instance) => {
                mapRef.current = instance?.getMap() ?? null;
              }}
              onLoad={() => setMapLoaded(true)}
              initialViewState={{
                longitude: -74.006,
                latitude: 40.7128,
                zoom: 12
              }}
              style={{ width: '100%', height: '100%' }}
              mapStyle={baseMapStyle(activeBaseMap)}
              maxTileCacheZoomLevels={6}
              cancelPendingTileRequestsWhileZooming={false}
              onClick={handleMapClick}
              onContextMenu={handleMapContextMenu}
              onMouseDown={handleMapMouseDown}
              onMouseUp={handleMapMouseUp}
              onMouseMove={handleMapMouseMove}
              onMoveEnd={schedulePoleFetch}
              cursor={isTracing || isIntegrating || activeTool === 'fiber-operation-corte' ? 'crosshair' : pathEdit ? 'copy' : undefined}
              dragPan={!isTracing}
              dragRotate={!isTracing}
              keyboard={false}
              interactiveLayerIds={CABLE_LAYER_IDS}
            >
              <NavigationControl position="top-right" />
              <ScaleControl position="bottom-right" unit="metric" maxWidth={110} />
              <MapScaleIndicator polesEnabled={preferences.showImportedPoles || snappingPoles} />
              <MapDirectionControl enabled={activeTab === 'map' && !slackBox && !slackPole} legendOpen={legendOpen && !legendDrag.moved} />
              <MapLayerControl current={activeBaseMap} defaultMap={preferences.defaultBaseMap} onChange={setActiveBaseMap} onSaveDefault={async () => {
                const response = await apiFetch('/auth/preferences', { method: 'PATCH', body: JSON.stringify({ defaultBaseMap: activeBaseMap }) });
                const body = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : 'No se pudo guardar la capa predeterminada.');
                setPreferences({ ...DEFAULT_PREFERENCES, ...body });
              }} />

              <MapToolbar activeTool={activeTool} onToolSelect={selectMapTool} />

              {elements.map((el) => (
                <Marker
                  key={`${el.kind}-${el.id}`}
                  longitude={el.lng}
                  latitude={el.lat}
                  anchor="center"
                  onClick={(e) => {
                    e.originalEvent.stopPropagation();
                    if (cutBusy) return;
                    if (activeTool === 'fiber-operation-corte') {
                      const connected = cables.filter(cable => cable.deviceConnections?.some(connection => connection.element?.id === el.id && connection.element.kind === el.kind));
                      setCutPoint(null);
                      if (connected.length === 1) { setCutCandidates(null); setCutPoint({ cableId: connected[0].id, code: connected[0].code, lat: el.lat, lng: el.lng, deviceId: el.id, deviceType: el.kind }); setMapHint(null); }
                      else if (connected.length > 1) { setCutCandidates({ lat: el.lat, lng: el.lng, code: el.code, deviceId: el.id, deviceType: el.kind, cables: connected }); setMapHint(null); }
                      else { setCutCandidates(null); setMapHint('Este dispositivo no tiene una fibra conectada. Selecciona un tramo de fibra.'); }
                      return;
                    }
                    if (activeTool.startsWith('fiber-operation-integracion-')) {
                      if (el.kind === 'MANGA' && el.raw?.mangaType === 'DISTRIBUCION') { setConnectionsTableTarget({ kind: 'MANGA', id: el.id, integrationMode: activeTool.endsWith('-auto') ? 'auto' : 'manual' }); setMapClickCoord(null); setIntegrationCandidates([]); setActiveTool('select'); setMapHint(null); }
                      else setMapHint('Selecciona una manga de distribución para configurar sus splitters.');
                      return;
                    }
                    if (activeTool === 'fiber-operation-sangrado') { setMapHint('Selecciona un tramo de fibra para colocar la manga de distribución.'); return; }
                    const target = reserveTarget(activeTool, el);
                    if (target !== undefined) {
                      if (target) { setSlackBox(target); setActiveTool('select'); }
                      return;
                    }
                    if (isTracing) {
                      addCablePoint({ lat: el.lat, lng: el.lng, ref: { type: el.kind, id: el.id } });
                      return;
                    }
                    if (pathEdit) return;
                    setSelectedCable(null);
                    setSelectedElement(el);
                    setActiveTool('select');
                  }}
                >
                  <button
                    type="button"
                    className={'network-marker ' + (isReserving ? (reserveTarget(activeTool, el) ? 'reserve-eligible' : 'reserve-ineligible') : '')}
                    aria-label={(isReserving && reserveTarget(activeTool, el) ? 'Abrir reservas de ' : '') + el.code}
                    disabled={isReserving && !reserveTarget(activeTool, el)}
                    style={{
                      ...markerShape(el),
                      backgroundColor: elementColor(el),
                      border: selectedElement?.id === el.id && selectedElement?.kind === el.kind
                        ? '3px solid #facc15'
                        : '2px solid white',
                      cursor: isReserving && !reserveTarget(activeTool, el) ? 'not-allowed' : isTracing ? 'crosshair' : 'pointer',
                    }}
                    title={`${el.code} (${ELEMENT_LABELS[el.kind]})`}
                  />
                </Marker>
              ))}

              {!isTracing && !pathEdit && (activeTool === 'select' || activeTool === 'fiber-operation-corte') && cutMarkers.map(marker => (
                <Marker key={`cut-${marker.id}`} longitude={marker.longitude} latitude={marker.latitude} anchor="center" style={{ zIndex: 6 }}>
                  <button type="button" className={`cut-marker${marker.inferred ? ' cut-marker-inferred' : ''}`} aria-label={`${marker.inferred ? 'Posible corte detectado' : 'Corte pendiente'} entre ${marker.cableCode} y ${marker.otherCableCode}`} title={`${marker.inferred ? 'Posible corte detectado por coincidencia' : 'Corte pendiente'}: ${marker.cableCode} / ${marker.otherCableCode}. Abrir empalme`} onClick={async event => {
                    event.stopPropagation();
                    if (cutBusy || savingRoute) return;
                    let selectedMarker = marker;
                    if (marker.inferred && canEdit) {
                      setCutBusy(true);
                      try {
                        const confirmed = await readJson(await apiFetch('/cables/cut-markers/confirm', { method: 'POST', body: JSON.stringify({ leftCableId: marker.cableId, rightCableId: marker.otherCableId }) }), 'No se pudo registrar el corte detectado') as { id: string };
                        selectedMarker = { ...marker, id: confirmed.id, inferred: false };
                        void fetchCutMarkers();
                      } catch (error) { setMapHint(error instanceof Error ? error.message : 'No se pudo registrar el corte detectado'); void fetchCutMarkers(); return; }
                      finally { setCutBusy(false); }
                    } else if (!canEdit && !marker.existingMangaId) {
                      setMapHint('Necesitas acceso de edición para gestionar este corte. Puedes solicitarlo en Peticiones.');
                      return;
                    }
                    if (selectedMarker.existingMangaId) { selectMapTool('select'); setConnectionsTableTarget({ kind: 'MANGA', id: selectedMarker.existingMangaId }); return; }
                    selectMapTool('add-manga-empalme');
                    setRepairMarker(selectedMarker);
                    const screen = mapRef.current?.project([selectedMarker.longitude, selectedMarker.latitude]);
                    setMapClickCoord({ lat: selectedMarker.latitude, lng: selectedMarker.longitude, x: screen?.x ?? 0, y: screen?.y ?? 0, cableId: selectedMarker.cableId });
                  }}><span aria-hidden="true">| |</span></button>
                </Marker>
              ))}

              {!isTracing && !pathEdit && elements.filter(el => (el.kind === 'NAP' || el.kind === 'MANGA') && boxSlacks.some(record => record.boxId === el.id)).map(el => (
                <Marker key={`slack-${el.id}`} longitude={el.lng} latitude={el.lat} anchor="center" offset={[23, -15]}>
                  <button type="button" className="slack-marker" title={`Reservas de cable de ${el.code}`} aria-label={`Ver reservas de cable de ${el.code}`} onClick={event => { event.stopPropagation(); if (cutBusy) return; setSlackBox(el); if (isReserving) setActiveTool('select'); }}><InfinityIcon size={21} aria-hidden="true" /></button>
                </Marker>
              ))}

              {!isTracing && !pathEdit && poleSlacks.map(pole => (
                <Marker key={`pole-slack-${pole.id}`} longitude={Number(pole.longitude)} latitude={Number(pole.latitude)} anchor="center" offset={[18, -15]}>
                  <button type="button" className="slack-marker" title={`Reservas del poste ${pole.code}`} aria-label={`Ver reservas del poste ${pole.code}`} onClick={event => { event.stopPropagation(); if (cutBusy) return; setSlackPole(pole); setActiveTool('select'); }}><InfinityIcon size={21} aria-hidden="true" /></button>
                </Marker>
              ))}

              {/* Marker uses CSS pixels, so it remains a small fixed-size point at every zoom. */}
              {(preferences.showImportedPoles || snappingPoles) && poles.length > 0 && (
                <Source id="imported-poles" type="geojson" data={poleGeoJson}>
                  <Layer
                    id="imported-poles-layer"
                    type="circle"
                    // Se oculta en cuanto el zoom baja del umbral, sin esperar a que se vuelvan a pedir los datos.
                    minzoom={POLE_MIN_ZOOM}
                    paint={{
                      'circle-radius': ['interpolate', ['linear'], ['zoom'], POLE_MIN_ZOOM, 3.5, 20, 5.5],
                      'circle-color': '#000000',
                      'circle-stroke-color': '#ffffff',
                      'circle-stroke-width': 0.8,
                    }}
                  />
                </Source>
              )}

              <Source id="cables" type="geojson" data={cableMapData}>
                <Layer
                  id="cables-line"
                  type="line"
                  paint={{
                    'line-color': previewColor && propertiesCable ? ['case', ['==', ['get', 'cableId'], propertiesCable.id], previewColor, ['get', 'color']] : ['get', 'color'],
                    'line-width': ['+', ['get', 'width'], ['case', ['==', ['get', 'cableId'], propertiesCable?.id ?? ''], 2, 0]],
                    'line-offset': ['get', 'offset'],
                    'line-opacity': ['case', ['==', ['get', 'cableId'], pathEdit?.cableId ?? ''], 0.25, 1],
                  }}
                  layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                />
                {/* Franja invisible más ancha para seleccionar fibras sin aumentar su grosor visual. */}
                <Layer
                  id="cables-hit"
                  type="line"
                  paint={{ 'line-color': '#000000', 'line-width': 16, 'line-opacity': 0.01, 'line-offset': ['get', 'offset'] }}
                  layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                />
              </Source>

              {isTracing && cablePoints.length >= 2 && (
                <Source
                  id="cable-draft"
                  type="geojson"
                  data={separatedCables.get('__draft__')!}
                >
                  <Layer
                    id="cable-draft-layer"
                    type="line"
                    paint={{ 'line-color': fiberColor, 'line-width': 4, 'line-offset': ['get', 'offset'] }}
                    layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                  />
                </Source>
              )}

              {/* Rubber-band segment: the line keeps extending live from the last confirmed
                  point toward the cursor, until the next click plants a new point. */}
              {cablePoints.length >= 1 && cableCursor && (
                <Source
                  id="cable-draft-preview"
                  type="geojson"
                  data={{
                    type: 'Feature',
                    properties: {},
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [cablePoints[cablePoints.length - 1].lng, cablePoints[cablePoints.length - 1].lat],
                        [cableCursor.lng, cableCursor.lat],
                      ],
                    },
                  }}
                >
                  <Layer
                    id="cable-draft-preview-layer"
                    type="line"
                    paint={{ 'line-color': fiberColor, 'line-width': 3, 'line-opacity': 0.7, 'line-dasharray': [2, 1.5] }}
                    layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                  />
                </Source>
              )}

              {snappingPoles && snapHover && (
                <Marker longitude={snapHover.lng} latitude={snapHover.lat} anchor="center" style={{ pointerEvents: 'none' }}>
                  <div className="snap-ring" />
                </Marker>
              )}

              {cablePoints.map((p, i) => (
                <Marker key={`cable-point-${i}`} longitude={p.lng} latitude={p.lat} anchor="center">
                  <div
                    title={p.ref ? 'Conectada a este dispositivo' : undefined}
                    style={{
                      width: p.ref ? '12px' : '8px',
                      height: p.ref ? '12px' : '8px',
                      backgroundColor: p.ref ? '#ffffff' : '#0f172a',
                      borderRadius: '50%',
                      border: `2px solid ${fiberColor}`,
                      boxShadow: p.ref ? '0 0 0 2px rgba(255,255,255,0.5)' : undefined,
                    }}
                  />
                </Marker>
              ))}

              {pathEdit && (
                <>
                  <Source
                    id="path-edit"
                    type="geojson"
                    data={{
                      type: 'Feature',
                      properties: {},
                      geometry: { type: 'LineString', coordinates: pathEdit.points.map((p) => [p.lng, p.lat]) },
                    }}
                  >
                    <Layer
                      id="path-edit-layer"
                      type="line"
                      paint={{ 'line-color': pathEdit.color, 'line-width': 4, 'line-dasharray': [2, 1.2] }}
                      layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                    />
                  </Source>
                  {pathEdit.points.map((p, i) => (
                    <Marker
                      key={`path-vertex-${i}`}
                      longitude={p.lng}
                      latitude={p.lat}
                      anchor="center"
                      draggable
                      onClick={(e) => e.originalEvent.stopPropagation()}
                      onDragStart={() => {
                        pathDragOrigin.current = { lat: p.lat, lng: p.lng };
                      }}
                      onDrag={(e) => movePathPoint(i, e.lngLat.lat, e.lngLat.lng)}
                      onDragEnd={(e) => {
                        const snapped = routePointAt(e.lngLat.lat, e.lngLat.lng);
                        if (snapped) {
                          movePathPoint(i, snapped.lat, snapped.lng);
                          setMapHint(null);
                          return;
                        }
                        // Soltado lejos de un poste: vuelve a donde estaba.
                        const origin = pathDragOrigin.current;
                        if (origin) movePathPoint(i, origin.lat, origin.lng);
                        setMapHint(poleHint(TRACE_RULE));
                      }}
                    >
                      <div
                        className="path-vertex"
                        style={{ borderColor: pathEdit.color }}
                        title={pathEdit.points.length > 2 ? 'Arrastra para mover · doble clic o clic derecho para quitar' : 'Arrastra para mover'}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          removePathPoint(i);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          removePathPoint(i);
                        }}
                      />
                    </Marker>
                  ))}
                </>
              )}

              {mapClickCoord && (placingKind || isIntegrating) && (
                <CreateNodeForm
                  key={`${isIntegrating ? 'integration' : placingKind}:${mapClickCoord.cableId ?? ''}:${mapClickCoord.lat}:${mapClickCoord.lng}`}
                  lng={mapClickCoord.lng}
                  lat={mapClickCoord.lat}
                  kind={isIntegrating ? 'MANGA' : placingKind!}
                  initialMangaType={activeTool === 'add-manga-empalme' ? 'EMPALME' : 'DISTRIBUCION'}
                  cableId={mapClickCoord.cableId}
                  additionalCables={repairMarker ? [{ id: repairMarker.otherCableId, code: repairMarker.otherCableCode }] : isIntegrating ? integrationCandidates : undefined}
                  initialAdditionalCableIds={repairMarker ? [repairMarker.otherCableId] : undefined}
                  cutMarkerId={repairMarker?.id}
                  onClose={() => { setMapClickCoord(null); if (repairMarker) { setRepairMarker(null); setActiveTool('select'); } else if (cutPreparingManga) { setCutPreparingManga(false); setActiveTool('fiber-operation-corte'); } }}
                  onSave={handleSaveNode}
                />
              )}

              {(activeTool === 'fiber-operation-corte' || cutPreparingManga) && cutPoint && <Marker longitude={cutPoint.lng} latitude={cutPoint.lat} anchor="center"><div className="cut-preview-marker" aria-label={`Punto seleccionado en ${cutPoint.code}`} /></Marker>}

              {selectedElement && activeTool === 'select' && (
                <ElementPropertiesPanel
                  element={selectedElement}
                  onClose={() => setSelectedElement(null)}
                  onEdit={() => setEditingElement(selectedElement)}
                  onDelete={() => handleDeleteElement(selectedElement)}
                  onViewSlacks={() => setSlackBox(selectedElement)}
                  onViewConnectionsTable={() => setConnectionsTableTarget({ kind: selectedElement.kind, id: selectedElement.id })}
                />
              )}

            </Map>

            {isReserving && (
              <div className="map-hint reserve-guidance" role="status">
                <span>Reserva: selecciona un poste, caja NAP o manga. Acércate para ver los postes.</span>
                <button type="button" className="btn-secondary" onClick={() => selectMapTool('select')}>Cancelar</button>
              </div>
            )}
            {activeTool === 'fiber-operation-corte' && !cutPoint && !cutCandidates && <div className="map-hint reserve-guidance" role="status"><span>Haz clic en una fibra o un dispositivo para seleccionar el punto de corte.</span><button type="button" className="btn-secondary" onClick={() => selectMapTool('select')}>Cancelar</button></div>}
            {activeTool === 'fiber-operation-corte' && cutCandidates && <CutCableChoice deviceCode={cutCandidates.code} cables={cutCandidates.cables} onCancel={() => setCutCandidates(null)} onChoose={(id) => { const cable = cutCandidates.cables.find(item => item.id === id); if (cable) setCutPoint({ cableId: cable.id, code: cable.code, lat: cutCandidates.lat, lng: cutCandidates.lng, deviceId: cutCandidates.deviceId, deviceType: cutCandidates.deviceType }); setCutCandidates(null); }} />}
            {activeTool === 'fiber-operation-corte' && cutPoint && <CutActionsMenu key={`${cutPoint.cableId}:${cutPoint.lat}:${cutPoint.lng}:${cutPoint.deviceId ?? ''}`} cableCode={cutPoint.code} latitude={cutPoint.lat} longitude={cutPoint.lng}
              onPreview={async () => { setCutBusy(true); try { return await readJson(await apiFetch(`/cables/${cutPoint.cableId}/split-preview`, { method: 'POST', body: JSON.stringify({ latitude: cutPoint.lat, longitude: cutPoint.lng, deviceId: cutPoint.deviceId, deviceType: cutPoint.deviceType }) }), 'No se pudieron consultar las reservas') as { reservations: Array<{ id: string; locationCode: string; locationType: string; meters: string }> }; } finally { setCutBusy(false); } }}
              onSplit={async (slackAllocations) => {
                setCutBusy(true);
                try {
                  const result = await readJson(await apiFetch(`/cables/${cutPoint.cableId}/split`, { method: 'POST', body: JSON.stringify({ latitude: cutPoint.lat, longitude: cutPoint.lng, deviceId: cutPoint.deviceId, deviceType: cutPoint.deviceType, slackAllocations }) }), 'No se pudo dividir la fibra') as { newCableCode: string };
                  setCutPoint(null); setActiveTool('select'); setMapHint(null); await fetchCables(); void fetchSlacks();
                  window.alert(`Cable dividido. Se creó ${result.newCableCode}; los dos tramos no están conectados entre sí.`);
                } finally { setCutBusy(false); }
              }}
              onCreateManga={() => { const screen = mapRef.current?.project([cutPoint.lng, cutPoint.lat]); setCutPreparingManga(true); setMapClickCoord({ lng: cutPoint.lng, lat: cutPoint.lat, x: screen?.x ?? 0, y: screen?.y ?? 0, cableId: cutPoint.cableId }); setActiveTool('add-manga-empalme'); }}
              onReserve={() => selectMapTool('reserve')}
              onChooseAnother={() => { setCutPoint(null); setMapHint(null); }}
              onCancel={() => selectMapTool('select')} />}
            {isIntegrating && !mapClickCoord && <div className="map-hint reserve-guidance" role="status"><span>Integración {activeTool.endsWith('-auto') ? 'automática' : 'manual'}: selecciona una manga existente o haz clic en una fibra o poste para crearla.</span><button type="button" className="btn-secondary" onClick={() => selectMapTool('select')}>Cancelar</button></div>}
            {mapHint ? (
              <DismissibleAlert className="map-hint map-hint-warning" onClose={() => setMapHint(null)}>{mapHint}</DismissibleAlert>
            ) : (
              (placingKind === 'NAP' || placingKind === 'MANGA') && (
                <div className="map-hint" role="status">
                  {activeTool === 'fiber-operation-sangrado'
                    ? 'Selecciona una fibra para colocar una manga de distribución y configurar su splitter.'
                    : placingKind === 'NAP'
                    ? 'Caja NAP: haz clic sobre un poste (punto negro). Si no los ves, acércate.'
                    : 'Manga: haz clic donde va. Si hay un poste cerca se imanta a él; si no cabe en un poste, colócala al lado.'}
                </div>
              )
            )}

            {isTracing && (
              <DrawPanel ariaLabel="Trazando fibra" title={'Trazando fibra'}>
                <p>
                  <strong>Empieza en el centro</strong> de un ODF, una manga o una caja NAP (puede seguir de una NAP a otra NAP o a una manga; un ODF solo se conecta con mangas): haz clic sobre ella (se imanta sola).
                  Después ve <strong>de poste en poste</strong>: cada punto se imanta al poste más cercano y no se puede
                  colocar fuera de uno. Cada dispositivo sobre el que hagas clic (u ODF/manga/NAP al que se imante el clic) se conecta
                  automáticamente con una configuración por defecto, que podrás cambiar después; uno por el que la línea solo pase cerca,
                  sin haberle hecho clic, no se conecta. Mantén y arrastra el botón <strong>derecho</strong> para mover el mapa.
                </p>
                <p className="muted">Ctrl+Z: deshacer · Ctrl+Mayús+Z o Ctrl+Y: rehacer</p>
                <p className="muted" aria-live="polite">{cablePoints.length} punto(s) agregado(s)</p>
                {cablePoints.length > 0 && !cablePoints[0].ref && (
                  <p className="trace-warning" role="alert">El primer punto debe estar en el centro de un dispositivo.</p>
                )}
                {traceConnections.length > 0 && (
                  <ul className="trace-connections" aria-label="Dispositivos conectados hasta ahora">
                    {traceConnections.map((c, i) => (
                      <li key={`${c.type}-${c.id}`}>
                        <span>{i === 0 ? 'Inicio' : 'Paso'}</span> {ELEMENT_LABELS[c.type]} {elements.find((el) => el.id === c.id)?.code}
                      </li>
                    ))}
                  </ul>
                )}
                <label className="visually-hidden" htmlFor="fiber-count-select">Hilos de la fibra</label>
                <select id="fiber-count-select" value={fiberCount} onChange={(e) => setFiberCount(Number(e.target.value))}>
                  {CABLE_FIBER_COUNTS.map((c) => (
                    <option key={c} value={c}>Fibra de {fiberCountLabel(c)}</option>
                  ))}
                </select>
                <div className="cable-draw-actions">
                  <button
                    className="btn-secondary"
                    onClick={handleUndoCablePoint}
                    disabled={!cableHistory.canUndo || savingRoute}
                    aria-label="Deshacer el último punto agregado"
                  >
                    Deshacer
                  </button>
                  <button className="btn-secondary" onClick={cableHistory.redo} disabled={!cableHistory.canRedo || savingRoute}>Rehacer</button>
                  <button
                    className="btn-secondary"
                    onClick={handleClearCable}
                    disabled={cablePoints.length === 0 || savingRoute}
                    aria-label="Borrar todos los puntos y empezar de nuevo"
                  >
                    Borrar todo
                  </button>
                  <button className="btn-secondary" onClick={handleCancelCable} disabled={savingRoute} aria-label="Cancelar el trazado de la fibra">
                    Cancelar
                  </button>
                  <button
                    className="btn-primary"
                    onClick={handleFinishRoute}
                    disabled={cablePoints.length < 2 || !cablePoints[0]?.ref || savingRoute}
                    aria-label="Finalizar y guardar la fibra"
                  >
                    {savingRoute ? 'Guardando...' : 'Finalizar fibra'}
                  </button>
                </div>
              </DrawPanel>
            )}

            {pathEdit && (
              <DrawPanel ariaLabel="Modificando trazado de la fibra" title={`Modificando ${pathEdit.code}`}>
                <p>
                  <strong>Arrastra</strong> los puntos para mover la fibra. <strong>Haz clic sobre la línea</strong> para agregar un
                  punto de giro y <strong>doble clic</strong> (o clic derecho) sobre un punto para quitarlo. Cada punto se imanta a un poste (o al
                  centro de un dispositivo): si lo sueltas lejos de uno vuelve a donde estaba. La fibra debe seguir
                  empezando en el centro de un ODF, una manga o una caja NAP (un ODF solo se conecta con mangas).
                </p>
                <p className="muted">Ctrl+Z: deshacer · Ctrl+Mayús+Z o Ctrl+Y: rehacer</p>
                <p className="muted" aria-live="polite">{pathEdit.points.length} punto(s)</p>
                {pathError && <DismissibleAlert className="trace-warning" onClose={() => setPathError(null)}>{pathError}</DismissibleAlert>}
                <div className="cable-draw-actions">
                  <button className="btn-secondary" onClick={pathHistory.undo} disabled={!pathHistory.canUndo || savingRoute}>Deshacer</button>
                  <button className="btn-secondary" onClick={pathHistory.redo} disabled={!pathHistory.canRedo || savingRoute}>Rehacer</button>
                  <button className="btn-secondary" onClick={restorePathEdit} disabled={savingRoute}>Descartar cambios</button>
                  <button className="btn-secondary cable-delete-inline" onClick={deletePathCable} disabled={savingRoute}>Eliminar fibra</button>
                </div>
                <div className="cable-draw-actions">
                  <button className="btn-secondary" onClick={cancelPathEdit} disabled={savingRoute}>Cancelar</button>
                  <button className="btn-primary" onClick={savePathEdit} disabled={savingRoute}>
                    {savingRoute ? 'Guardando...' : 'Guardar trazado'}
                  </button>
                </div>
              </DrawPanel>
            )}

            <div ref={legendDrag.panelRef} className="map-overlay" style={legendDrag.style ? { ...legendDrag.style, bottom: 'auto' } : undefined}>
              <div className={`overlay-panel ${legendOpen ? 'expanded' : 'collapsed'}`}>
                <div className="overlay-panel-header">
                <button type="button" className="overlay-panel-grip" title="Arrastra para mover; doble clic para restablecer" aria-label="Mover leyenda: usa las flechas; Inicio para restablecer" {...legendDrag.headerProps} {...legendDrag.handleProps}><GripVertical size={17} aria-hidden="true" /></button>
                <button
                  type="button"
                  className="overlay-panel-toggle"
                  onClick={() => setLegendOpen((prev) => !prev)}
                  aria-expanded={legendOpen}
                  aria-controls="infrastructure-legend-body"
                >
                  <h3>Infraestructura</h3>
                  {legendOpen ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
                </button>
                </div>
                {legendOpen && (
                  <div className="overlay-panel-body" id="infrastructure-legend-body">
                    <div className="legend-item">
                      <span style={{ ...markerShape({ kind: 'ODF' } as NetworkElement), backgroundColor: ELEMENT_COLORS.ODF, display: 'inline-block' }}></span> ODF
                    </div>
                    {MANGA_TYPES.map((t) => (
                      <div className="legend-item" key={t.value}>
                        <span style={{ ...markerShape({ kind: 'MANGA' } as NetworkElement), backgroundColor: MANGA_COLORS[t.value], display: 'inline-block' }}></span> Manga {MANGA_TYPE_LABELS[t.value].toLowerCase()}
                      </div>
                    ))}
                    <div className="legend-item">
                      <span style={{ ...markerShape({ kind: 'NAP' } as NetworkElement), backgroundColor: ELEMENT_COLORS.NAP, display: 'inline-block' }}></span> Caja NAP
                    </div>
                    <div className="legend-item">
                      <span className="slack-marker" style={{ cursor: 'default', flexShrink: 0 }} aria-hidden="true"><InfinityIcon size={14} /></span> Reserva
                    </div>
                    <div className="legend-item">
                      <span className="pole-marker pole-marker-legend" aria-hidden="true"></span> Poste importado (se ve al acercar el zoom)
                    </div>
                    <div className="legend-item"><strong>Colores predeterminados</strong></div>
                    {CABLE_FIBER_COUNTS.map((count) => (
                      <div className="legend-item" key={`fiber-${count}`}>
                        <span style={{ backgroundColor: defaultFiberColor(count), width: 18, height: 3, display: 'inline-block' }}></span> Fibra de {fiberCountLabel(count)} ({FIBER_COLOR_BY_COUNT[count].name.toLowerCase()})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {propertiesCable && (
              <CablePropertiesPanel
                key={propertiesCable.id}
                cable={propertiesCable}
                canEdit={canEdit}
                preview={previewColor}
                onPreview={preview => setSelectedCable({ id: propertiesCable.id, view: 'properties', preview })}
                onSaved={(color, inspect) => {
                  setCables(items => items.map(item => item.id === propertiesCable.id ? { ...item, color } : item));
                  // Una respuesta tardía no debe reabrir el panel ni cambiar otra selección.
                  setSelectedCable(current => current === selectedCable
                    ? { id: propertiesCable.id, view: inspect ? 'inspector' : 'properties' }
                    : current);
                }}
                onInspect={() => setSelectedCable({ id: propertiesCable.id, view: 'inspector' })}
                onClose={() => setSelectedCable(null)}
              />
            )}
            {selectedCable?.view === 'inspector' && (
              <CableInspectorModal cableId={selectedCable.id} canEdit={canEdit} onClose={() => setSelectedCable(null)} onEditPath={startPathEdit} onChanged={fetchCables} confirmDelete={preferences.confirmDestructiveActions} />
            )}
        </div>

        {activeTab === 'administration' && <AdministrationPage key={user.id} />}
        {canEdit && activeTab === 'pole-import' && (
          <PoleImportPage onImportCompleted={fetchPoles} onOpenMap={() => handleSelectTab('map')} />
        )}

        {activeTab === 'nodes' && (
          <NodesPage
            onViewFiber={(fiber) => {
              setActiveTool('select');
              setSelectedElement(null);
              setSelectedCable({ id: fiber.id, view: 'inspector' });
              if (fiber.path[0]) flyToLocation(fiber.path[0].lng, fiber.path[0].lat);
            }}
            onViewElement={(element) => {
              setSelectedCable(null);
              setSelectedElement(element);
              setActiveTool('select');
              flyToLocation(element.lng, element.lat);
            }}
          />
        )}

        {activeTab === 'clients' && (
          <ClientsPage />
        )}

        {canEdit && activeTab === 'box-editor' && (
          <BoxEditorPage
            initialBoxId={preloadBoxId}
            onConsumeInitialBoxId={() => { setPreloadBoxId(null); setPreloadKind(null); }}
            onBoxOpened={(id, kind) => setWorkDevice({ id, kind })}
          />
        )}

        {activeTab === 'trace' && (
          <TracePage initialBoxId={preloadBoxId} initialDeviceKind={preloadKind} initialFiberId={preloadFiberId}
            onConsumeInitialBoxId={() => { setPreloadBoxId(null); setPreloadKind(null); setPreloadFiberId(null); }}
            onOpenConnections={(kind, id) => setConnectionsTableTarget({ kind, id })} />
        )}

        {activeTab === 'settings' && (
          <SettingsPage
            user={user}
            preferences={preferences}
            onPreferencesSaved={(saved) => {
              const next = { ...DEFAULT_PREFERENCES, ...saved };
              setPreferences(next);
              setActiveBaseMap(next.defaultBaseMap);
              setLegendOpen(next.showLegend);
            }}
          />
        )}
      </main>

      {connectionsTableTarget && (
        <ConnectionsTableModal elementKind={connectionsTableTarget.kind} elementId={connectionsTableTarget.id} integrationMode={connectionsTableTarget.integrationMode} sangrado={connectionsTableTarget.sangrado}
          canEdit={canEdit} onCablesChanged={fetchCables}
          onClose={() => { setConnectionsTableTarget(null); void fetchCutMarkers(); }}
          onTrace={(fiberId) => openTrace(connectionsTableTarget.kind, connectionsTableTarget.id, fiberId)} />
      )}

      {slackBox && <BoxSlackModal key={slackBox.id} box={slackBox} canManage={canEdit} onClose={() => setSlackBox(null)} onChanged={fetchSlacks} />}
      {slackPole && <BoxSlackModal key={`pole-${slackPole.id}`} pole={slackPole} canManage={canEdit} onClose={() => setSlackPole(null)} onChanged={fetchSlacks} />}
      {editingElement && (
        <EditEntityModal
          title={`Editar ${ELEMENT_LABELS[editingElement.kind]}: ${editingElement.name || editingElement.code}`}
          initialValues={elementEditValues(editingElement)}
          onClose={() => setEditingElement(null)}
          onSave={handleUpdateElement}
          fields={elementEditFields(editingElement)}
        />
      )}
    </div>
  );
}

export default App;
