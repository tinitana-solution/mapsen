type Point = { lat: number; lng: number };
type Route = { id: string; path: Point[] };
type XY = { x: number; y: number };
type Vertex = XY & { routes: Set<string> };
type Part = { id: string; index: number; from: Point; to: Point; start: XY; end: XY; reversed: boolean; offset: number };

const METERS_PER_DEGREE = 111_320;
const SHARED_DISTANCE_METERS = 2;
const VERTEX_CELL_METERS = 100;
const GROUP_CELL_METERS = SHARED_DISTANCE_METERS;
const LANE_GAP_PX = 9;
const cellKey = (x: number, y: number) => `${x}:${y}`;
const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

// Se divide solo la representación visual. La ruta guardada y sus vértices no se modifican.
// Un tramo puede compartir postes con otro que tiene más vértices o está a menos de 2 m.
export function separateCableSegments(routes: Route[]) {
  const points = routes.flatMap((route) => route.path).filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));
  const meanLatitude = points.length ? points.reduce((sum, point) => sum + point.lat, 0) / points.length : 0;
  const longitudeScale = METERS_PER_DEGREE * Math.max(Math.cos(meanLatitude * Math.PI / 180), 0.01);
  const project = (point: Point): XY => ({ x: point.lng * longitudeScale, y: point.lat * METERS_PER_DEGREE });
  const vertices = new Map<string, Vertex[]>();
  const byCoordinates = new Map<string, Vertex>();
  for (const route of routes) for (const point of route.path) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
    const xy = project(point);
    const coordinateKey = `${point.lng}:${point.lat}`;
    const existing = byCoordinates.get(coordinateKey);
    if (existing) { existing.routes.add(route.id); continue; }
    const vertex = { ...xy, routes: new Set([route.id]) };
    byCoordinates.set(coordinateKey, vertex);
    const key = cellKey(Math.floor(xy.x / VERTEX_CELL_METERS), Math.floor(xy.y / VERTEX_CELL_METERS));
    const bucket = vertices.get(key) ?? [];
    bucket.push(vertex);
    vertices.set(key, bucket);
  }

  const parts: Part[] = [];
  for (const route of routes) for (let index = 0; index < route.path.length - 1; index++) {
    const from = route.path[index], to = route.path[index + 1];
    if (![from.lat, from.lng, to.lat, to.lng].every(Number.isFinite)) continue;
    const a = project(from), b = project(to);
    const dx = b.x - a.x, dy = b.y - a.y, lengthSq = dx * dx + dy * dy;
    const positions = [0, 1];
    if (lengthSq > 0) {
      // Recorre las celdas tocadas por el tramo y sus vecinas, sin recorrer todos los postes de la red.
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (VERTEX_CELL_METERS / 2)));
      const consider = (vertex: Vertex) => {
        if (vertex.routes.size === 1 && vertex.routes.has(route.id)) return;
        const t = ((vertex.x - a.x) * dx + (vertex.y - a.y) * dy) / lengthSq;
        if (t <= 0 || t >= 1) return;
        if (distance(vertex, { x: a.x + t * dx, y: a.y + t * dy }) <= SHARED_DISTANCE_METERS) positions.push(t);
      };
      if (steps > 5000) {
        // Un tramo excepcionalmente largo no debe recorrer cientos de miles de celdas vacías.
        for (const vertex of byCoordinates.values()) consider(vertex);
      } else {
        const visited = new Set<string>();
        for (let step = 0; step <= steps; step++) {
          const x = Math.floor((a.x + dx * step / steps) / VERTEX_CELL_METERS);
          const y = Math.floor((a.y + dy * step / steps) / VERTEX_CELL_METERS);
          for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
            const key = cellKey(x + ox, y + oy);
            if (visited.has(key)) continue;
            visited.add(key);
            for (const vertex of vertices.get(key) ?? []) consider(vertex);
          }
        }
      }
    }
    positions.sort((left, right) => left - right);
    const distinct = [0];
    const length = Math.sqrt(lengthSq);
    for (const position of positions) {
      if (position > 0 && position < 1 && (position - distinct[distinct.length - 1]) * length > 0.05 && (1 - position) * length > 0.05) distinct.push(position);
    }
    distinct.push(1);
    const at = (t: number): Point => ({ lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t });
    for (let i = 1; i < distinct.length; i++) {
      const startPoint = at(distinct[i - 1]), endPoint = at(distinct[i]);
      const startXY = project(startPoint), endXY = project(endPoint);
      parts.push({ id: route.id, index, from: startPoint, to: endPoint, start: startXY, end: endXY, reversed: false, offset: 0 });
    }
  }

  // Agrupa tramos casi coincidentes, pero no cruces ni tramos de un mismo cable.
  const groups: Array<{ start: XY; end: XY; parts: Part[]; routeIds: Set<string> }> = [];
  const grid = new Map<string, number[]>();
  for (const part of [...parts].sort((a, b) => a.id.localeCompare(b.id) || a.index - b.index)) {
    let group: typeof groups[number] | undefined;
    for (const [endpoint, reversed] of [[part.start, false], [part.end, true]] as const) {
      const x = Math.floor(endpoint.x / GROUP_CELL_METERS), y = Math.floor(endpoint.y / GROUP_CELL_METERS);
      for (let ox = -1; ox <= 1 && !group; ox++) for (let oy = -1; oy <= 1 && !group; oy++) {
        for (const groupIndex of grid.get(cellKey(x + ox, y + oy)) ?? []) {
          const candidate = groups[groupIndex];
          const opposite = reversed ? part.start : part.end;
          if (!candidate.routeIds.has(part.id) && distance(candidate.start, endpoint) <= SHARED_DISTANCE_METERS && distance(candidate.end, opposite) <= SHARED_DISTANCE_METERS) {
            group = candidate; part.reversed = reversed; break;
          }
        }
      }
      if (group) break;
    }
    if (!group) {
      group = { start: part.start, end: part.end, parts: [], routeIds: new Set() };
      const key = cellKey(Math.floor(part.start.x / GROUP_CELL_METERS), Math.floor(part.start.y / GROUP_CELL_METERS));
      const bucket = grid.get(key) ?? [];
      bucket.push(groups.length);
      grid.set(key, bucket);
      groups.push(group);
    }
    group.parts.push(part);
    group.routeIds.add(part.id);
  }
  for (const group of groups) group.parts.forEach((part, index) => {
    part.offset = (index - (group.parts.length - 1) / 2) * LANE_GAP_PX * (part.reversed ? -1 : 1);
  });

  const result = new Map(routes.map((route) => [route.id, { type: 'FeatureCollection' as const, features: [] as Array<{
    type: 'Feature'; properties: { cableId: string; offset: number }; geometry: { type: 'LineString'; coordinates: number[][] };
  }> }]));
  for (const part of parts) result.get(part.id)?.features.push({
    type: 'Feature', properties: { cableId: part.id, offset: part.offset },
    geometry: { type: 'LineString', coordinates: [[part.from.lng, part.from.lat], [part.to.lng, part.to.lat]] },
  });
  return result;
}
