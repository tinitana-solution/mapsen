import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { extractPlacemarks, ImportCancelled, parseKmz, parsePlacemark } from '../src/lib/kmz.ts';

test('lee puntos KML con prefijo de espacio de nombres y nombres CDATA', () => {
  const block = '<kml:Placemark><kml:name><![CDATA[Poste &amp; 1]]></kml:name><kml:Point><kml:coordinates> -79.21,-3.97,4 </kml:coordinates></kml:Point></kml:Placemark>';
  assert.deepEqual(parsePlacemark(block, 1), { code: 'Poste--1', name: 'Poste & 1', latitude: -3.97, longitude: -79.21, notes: undefined });
});

test('importa puntos de todos los KML de un KMZ y cuenta geometrías ignoradas', async () => {
  const zip = new JSZip();
  zip.file('doc.kml', '<kml><Placemark><name>Uno</name><Point><coordinates>-79,-3</coordinates></Point></Placemark><Placemark><LineString/></Placemark></kml>');
  zip.file('carpeta/otro.kml', '<kml:kml><kml:Placemark><kml:Point><kml:coordinates>-78,-2</kml:coordinates></kml:Point></kml:Placemark></kml:kml>');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const file = new File([bytes], 'postes.kmz');
  const result = await parseKmz(file);
  assert.equal(result.poles.length, 2);
  assert.equal(result.ignored, 1);
  assert.deepEqual(result.poles.map(pole => pole.latitude), [-3, -2]);
});

test('permite cancelar antes de leer el archivo', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(parseKmz(new File([], 'cancelado.kmz'), { signal: controller.signal }), ImportCancelled);
});

test('rechaza coordenadas incompletas y geometrías sin puntos', () => {
  for (const coordinates of [',-3.97', '-79.2,', '181,0', '0,91']) {
    assert.equal(parsePlacemark(`<Placemark><Point><coordinates>${coordinates}</coordinates></Point></Placemark>`, 1), null);
  }
  assert.equal(parsePlacemark('<Placemark><LineString><coordinates>1,2 3,4</coordinates></LineString></Placemark>', 1), null);
});

test('reconstruye etiquetas partidas y extrae varios puntos en fragmentos', () => {
  const input = '<kml:kml><kml:Placemark><kml:Point><kml:coordinates>-79,-3</kml:coordinates></kml:Point></kml:Placemark><Placemark><Point><coordinates>-78,-2</coordinates></Point></Placemark></kml:kml>';
  const blocks: string[] = [];
  const state = { skipping: false };
  let remainder = '';
  for (let offset = 0; offset < input.length; offset += 7) {
    remainder = extractPlacemarks(remainder + input.slice(offset, offset + 7), block => blocks.push(block), state);
  }
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map((block, i) => parsePlacemark(block, i + 1)?.latitude), [-3, -2]);
});
