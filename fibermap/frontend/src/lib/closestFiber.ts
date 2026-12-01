type Point = { lat: number; lng: number };

// Proyección local para elegir el lugar de la manga y detectar otras fibras en el mismo punto.
export function closestFiberPoint(point: Point, path: Point[]) {
  const xScale = 111320 * Math.cos(point.lat * Math.PI / 180);
  const yScale = 110540;
  let best: { point: Point; distance: number } | null = null;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const ax = (a.lng - point.lng) * xScale, ay = (a.lat - point.lat) * yScale;
    const dx = (b.lng - a.lng) * xScale, dy = (b.lat - a.lat) * yScale;
    const denominator = dx * dx + dy * dy;
    const t = denominator ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denominator)) : 0;
    const distance = Math.hypot(ax + t * dx, ay + t * dy);
    if (!best || distance < best.distance) best = { point: { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }, distance };
  }
  return best;
}
