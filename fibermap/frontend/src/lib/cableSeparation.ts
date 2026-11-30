type Point = { lat: number; lng: number };
type Route = { id: string; path: Point[] };

// El desplazamiento es solo visual: la geometría original nunca se altera.
export function separateCableSegments(routes: Route[]) {
  const groups = new Map<string, Array<{ id: string; index: number; reversed: boolean }>>();
  const key = (p: Point) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
  for (const route of routes) {
    for (let index = 0; index < route.path.length - 1; index++) {
      const a = key(route.path[index]);
      const b = key(route.path[index + 1]);
      if (a === b) continue;
      const reversed = a > b;
      const segment = reversed ? `${b}|${a}` : `${a}|${b}`;
      const group = groups.get(segment) ?? [];
      group.push({ id: route.id, index, reversed });
      groups.set(segment, group);
    }
  }
  const offsets = new Map<string, number>();
  for (const group of groups.values()) {
    group.sort((a, b) => a.id.localeCompare(b.id) || a.index - b.index);
    group.forEach((item, index) => offsets.set(`${item.id}:${item.index}`, (index - (group.length - 1) / 2) * 9 * (item.reversed ? -1 : 1)));
  }
  return new Map(routes.map(route => [route.id, {
    type: 'FeatureCollection' as const,
    features: route.path.slice(1).map((point, index) => ({
      type: 'Feature' as const,
      properties: { cableId: route.id, offset: offsets.get(`${route.id}:${index}`) ?? 0 },
      geometry: { type: 'LineString' as const, coordinates: [[route.path[index].lng, route.path[index].lat], [point.lng, point.lat]] },
    })),
  }]));
}
