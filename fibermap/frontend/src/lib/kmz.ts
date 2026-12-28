import JSZip from 'jszip';

export interface ParsedPole {
  code: string;
  name: string;
  latitude: number;
  longitude: number;
  material?: string;
  owner?: string;
  notes?: string;
}

export interface KmzProgress {
  processedBytes: number;
  totalBytes: number;
  poles: number;
}

export class ImportCancelled extends Error {
  constructor() {
    super('Lectura cancelada.');
    this.name = 'ImportCancelled';
  }
}

// Un KMZ con el inventario de una empresa eléctrica puede descomprimirse a cientos de MB (el de
// ejemplo: 26 MB -> 954 MB). JavaScript no admite textos de más de ~512 MB, así que el KML se lee
// por partes y de cada <Placemark> solo se conserva lo necesario, sin armar nunca el texto completo.
const MAX_PLACEMARK_CHARS = 2_000_000;
const MAX_PARSED_POLES = 600_000;
const PLACEMARK_START = /<(?:[\w.-]+:)?Placemark(?=[\s>])/g;
const PLACEMARK_END = /<\/(?:[\w.-]+:)?Placemark\s*>/g;
const TAG_TAIL = 256;

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decodeEntities = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (entity, key: string) => {
  if (key[0] !== '#') return ENTITIES[key.toLowerCase()] ?? entity;
  const value = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : entity;
});

function cleanValue(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const text = decodeEntities(raw.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')).trim();
  return !text || text === '<Null>' ? undefined : text;
}

const FIELD_LABELS = ['CODIGOELEMENTO', 'MIOID', 'Subtipo', 'Propiedad', 'Codigo Estructura', 'Tipo Uso Poste', 'Parroquia', 'Canton', 'Observaciones'] as const;
type FieldLabel = (typeof FIELD_LABELS)[number];
const fieldKey = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '').toUpperCase();

// Acepta tanto tablas HTML en description como ExtendedData/Data y SimpleData estándar de KML.
function inventoryFields(block: string, description: string) {
  const fields = new Map<string, string>();
  const put = (key: string | undefined, value: string | undefined) => {
    const cleanKey = cleanValue(key);
    const clean = cleanValue(cleanValue(value)?.replace(/<[^>]*>/g, ' '));
    if (cleanKey && clean) fields.set(fieldKey(cleanKey), clean);
  };
  const html = decodeEntities(description);
  const cells = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>\s*<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi;
  for (const match of html.matchAll(cells)) put(match[1].replace(/<[^>]*>/g, ' '), match[2]);
  const data = /<(?:[\w.-]+:)?(Data|SimpleData)\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?\1\s*>/gi;
  for (const match of block.matchAll(data)) {
    const name = /(?:^|\s)name\s*=\s*["']([^"']+)["']/i.exec(match[2])?.[1];
    const value = match[1].toLowerCase() === 'data' ? /<(?:[\w.-]+:)?value\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?value\s*>/i.exec(match[3])?.[1] : match[3];
    put(name, value);
  }
  return (label: FieldLabel) => fields.get(fieldKey(label));
}

const POINT_BLOCK = /<(?:[\w.-]+:)?Point(?=[\s>])[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?Point\s*>/g;
const COORDINATES_PATTERN = /<(?:[\w.-]+:)?coordinates\b[^>]*>\s*([^<]+?)\s*<\/(?:[\w.-]+:)?coordinates\s*>/;
const NAME_PATTERN = /<(?:[\w.-]+:)?name\s*>([\s\S]*?)<\/(?:[\w.-]+:)?name\s*>/;
const DESCRIPTION_PATTERN = /<(?:[\w.-]+:)?description\s*>([\s\S]*?)<\/(?:[\w.-]+:)?description\s*>/;

function materialOf(subtype: string | undefined): string {
  const text = (subtype ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (text.includes('hormigon')) return 'HORMIGON';
  if (text.includes('madera')) return 'MADERA';
  if (text.includes('plastico')) return 'PLASTICO';
  if (text.includes('metalico')) return 'METALICO';
  if (text.includes('torre')) return 'TORRE';
  return 'OTHER';
}

const slug = (value: string) => value.trim().replace(/\s+/g, '-').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 70);

// Convierte un <Placemark> en un poste. Devuelve null si no es un punto (líneas y polígonos se ignoran).
export function parsePlacemark(block: string, index: number, pointBlock?: string): ParsedPole | null {
  const point = pointBlock ?? [...block.matchAll(POINT_BLOCK)][0]?.[1];
  const coordinates = point && COORDINATES_PATTERN.exec(point)?.[1];
  if (!coordinates) return null;
  const [lonText, latText] = coordinates.trim().split(/\s+/)[0].split(',');
  if (!lonText?.trim() || !latText?.trim()) return null;
  const longitude = Number(lonText);
  const latitude = Number(latText);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;

  const rawName = cleanValue(NAME_PATTERN.exec(block)?.[1]?.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1'));
  const description = (DESCRIPTION_PATTERN.exec(block)?.[1] ?? '').replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '');

  const field = inventoryFields(block, description);
  const elementCode = field('CODIGOELEMENTO');
  const subtype = field('Subtipo');
  const hasInventoryFields = Boolean(elementCode || subtype || field('MIOID'));

  if (!hasInventoryFields) {
    // KML genérico: el <name> es el nombre del punto y la descripción (sin etiquetas) son sus notas.
    const plain = decodeEntities(description.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    const code = slug(rawName ?? '') || `POSTE-${index}`;
    return { code, name: (rawName ?? code).slice(0, 200), latitude, longitude, notes: plain ? plain.slice(0, 500) : undefined };
  }

  // Inventario de empresa eléctrica: el <name> es el usuario que lo creó, no un código de poste.
  const idCode = elementCode ?? field('MIOID');
  const normalizedCode = idCode ? slug(idCode) : '';
  const code = normalizedCode ? `P-${normalizedCode}` : `POSTE-${index}`;
  const notes = [
    field('Canton') && `Cantón ${field('Canton')}`,
    field('Parroquia') && `Parroquia ${field('Parroquia')}`,
    field('Codigo Estructura') && `Estructura ${field('Codigo Estructura')}`,
    field('Tipo Uso Poste') && `Uso: ${field('Tipo Uso Poste')}`,
    field('Observaciones'),
  ].filter(Boolean).join(' · ');

  return {
    code,
    name: `Poste ${idCode ?? index}`.slice(0, 200),
    latitude,
    longitude,
    material: materialOf(subtype),
    owner: field('Propiedad')?.slice(0, 120),
    notes: notes ? notes.slice(0, 500) : undefined,
  };
}

export interface ExtractState {
  // true mientras se descarta un <Placemark> enorme (p. ej. una línea con miles de vértices).
  skipping: boolean;
}

// Extrae del texto acumulado cada <Placemark> completo y devuelve el resto (un Placemark a medias o
// el final del texto, por si una etiqueta quedó partida entre dos partes). El resto es siempre pequeño.
export function extractPlacemarks(buffer: string, onBlock: (block: string) => void, state: ExtractState, onSkipped?: () => void): string {
  let pos = 0;
  for (;;) {
    if (state.skipping) {
      PLACEMARK_END.lastIndex = pos;
      const end = PLACEMARK_END.exec(buffer);
      if (!end) return buffer.slice(Math.max(pos, buffer.length - TAG_TAIL));
      pos = end.index + end[0].length;
      state.skipping = false;
      continue;
    }
    PLACEMARK_START.lastIndex = pos;
    const match = PLACEMARK_START.exec(buffer);
    if (!match) return buffer.slice(Math.max(pos, buffer.length - TAG_TAIL));
    const start = match.index;
    PLACEMARK_END.lastIndex = start;
    const end = PLACEMARK_END.exec(buffer);
    if (!end) {
      if (buffer.length - start > MAX_PLACEMARK_CHARS) {
        state.skipping = true;
        onSkipped?.();
        return buffer.slice(-TAG_TAIL);
      }
      return buffer.slice(start);
    }
    if (end.index + end[0].length - start > MAX_PLACEMARK_CHARS) onSkipped?.();
    else onBlock(buffer.slice(start, end.index + end[0].length));
    pos = end.index + end[0].length;
  }
}

interface ParseOptions {
  onProgress?: (progress: KmzProgress) => void;
  signal?: AbortSignal;
}

export async function parseKmz(file: File, { onProgress, signal }: ParseOptions = {}): Promise<{ poles: ParsedPole[]; ignored: number }> {
  if (signal?.aborted) throw new ImportCancelled();
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(await file.arrayBuffer()); }
  catch { throw new Error('No se pudo abrir el KMZ. Comprueba que sea un archivo KMZ válido y no esté dañado.'); }
  if (signal?.aborted) throw new ImportCancelled();
  const entries = Object.values(zip.files).filter((item) => !item.dir && item.name.toLowerCase().endsWith('.kml'));
  if (!entries.length) throw new Error('El KMZ no contiene un archivo KML.');
  // JSZip no expone el tamaño descomprimido en su API pública; se usa solo para la barra de progreso.
  const totalBytes = entries.reduce((sum, entry) => sum + ((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
  const poles: ParsedPole[] = [];
  let placemarks = 0;
  let ignored = 0;
  let processedBytes = 0;
  let lastReport = 0;

  const handle = (block: string) => {
    const points = [...block.matchAll(POINT_BLOCK)];
    if (!points.length) { placemarks += 1; ignored += 1; return; }
    for (const point of points) {
      placemarks += 1;
      const pole = parsePlacemark(block, placemarks, point[1]);
      if (!pole) { ignored += 1; continue; }
      if (poles.length >= MAX_PARSED_POLES) {
        throw new Error(`El archivo tiene más de ${MAX_PARSED_POLES.toLocaleString()} postes. Divídelo en varios KMZ por zona.`);
      }
      poles.push(pole);
    }
  };

  const skipOversized = () => { placemarks += 1; ignored += 1; };
  for (const entry of entries) {
    if (signal?.aborted) throw new ImportCancelled();
    const decoder = new TextDecoder('utf-8');
    const state: ExtractState = { skipping: false };
    let buffer = '';
    await new Promise<void>((resolve, reject) => {
    // internalStream entrega el KML descomprimido en trozos, sin cargarlo entero en memoria.
    const stream = (entry as unknown as { internalStream: (type: 'uint8array') => any }).internalStream('uint8array');
    stream
      .on('data', (chunk: Uint8Array) => {
        if (signal?.aborted) {
          stream.pause();
          reject(new ImportCancelled());
          return;
        }
        try {
          processedBytes += chunk.length;
          buffer = extractPlacemarks(buffer + decoder.decode(chunk, { stream: true }), handle, state, skipOversized);
        } catch (error) {
          stream.pause();
          reject(error);
          return;
        }
        const now = performance.now();
        if (onProgress && now - lastReport > 150) {
          lastReport = now;
          onProgress({ processedBytes, totalBytes, poles: poles.length });
        }
      })
      .on('error', reject)
      .on('end', () => {
        try {
          const rest = extractPlacemarks(buffer + decoder.decode(), handle, state, skipOversized);
          PLACEMARK_START.lastIndex = 0;
          if (state.skipping || PLACEMARK_START.test(rest)) throw new Error('El KML está incompleto: falta cerrar un Placemark.');
          resolve();
        } catch (error) { reject(error); }
      })
      .resume();
    });
  }

  onProgress?.({ processedBytes: totalBytes || processedBytes, totalBytes, poles: poles.length });
  if (poles.length === 0) throw new Error('No se encontraron puntos (Placemark con Point) válidos en el KMZ.');
  return { poles, ignored };
}
