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

test('lee ExtendedData y SimpleData con entidades y conserva los campos del inventario', () => {
  const block = `<Placemark><name>Operador</name><ExtendedData>
    <Data name="CODIGO_ELEMENTO"><value>EL&#45;12</value></Data>
    <SchemaData><SimpleData name="Subtipo"><![CDATA[Hormigón]]></SimpleData>
    <SimpleData name="Propiedad">Red &#x4e;orte</SimpleData></SchemaData>
  </ExtendedData><Point><coordinates>-79,-3,10</coordinates></Point></Placemark>`;
  assert.deepEqual(parsePlacemark(block, 1), { code: 'P-EL-12', name: 'Poste EL-12', latitude: -3, longitude: -79, material: 'HORMIGON', owner: 'Red Norte', notes: undefined });
});

test('lee campos en tablas HTML con atributos y encabezados', () => {
  const block = `<Placemark><description><![CDATA[<table><tr><th class="etiqueta">CODIGOELEMENTO</th><td class="valor">99</td></tr><tr><td>Subtipo</td><td>Madera</td></tr></table>]]></description><Point><coordinates>-79,-3</coordinates></Point></Placemark>`;
  assert.equal(parsePlacemark(block, 1)?.code, 'P-99');
  assert.equal(parsePlacemark(block, 1)?.material, 'MADERA');
});

test('no confunde una línea con las coordenadas de un punto vacío', () => {
  assert.equal(parsePlacemark('<Placemark><Point></Point><LineString><coordinates>-79,-3</coordinates></LineString></Placemark>', 1), null);
});

test('importa todos los puntos de una geometría múltiple', async () => {
  const zip = new JSZip();
  zip.file('doc.kml', '<kml><Placemark><name>Poste</name><MultiGeometry><Point><coordinates>-79,-3</coordinates></Point><Point><coordinates>-78,-2</coordinates></Point></MultiGeometry></Placemark></kml>');
  const result = await parseKmz(new File([await zip.generateAsync({ type: 'uint8array' })], 'multiple.kmz'));
  assert.deepEqual(result.poles.map((pole) => [pole.longitude, pole.latitude]), [[-79, -3], [-78, -2]]);
});

test('informa elementos demasiado grandes y rechaza puntos incompletos', async () => {
  const zip = new JSZip();
  zip.file('doc.kml', `<kml><Placemark><LineString>${'x'.repeat(2_000_100)}</LineString></Placemark><Placemark><Point><coordinates>-79,-3</coordinates></Point></Placemark></kml>`);
  const result = await parseKmz(new File([await zip.generateAsync({ type: 'uint8array' })], 'grande.kmz'));
  assert.equal(result.ignored, 1);
  assert.equal(result.poles.length, 1);
  const broken = new JSZip();
  broken.file('doc.kml', '<kml><Placemark><Point><coordinates>-79,-3</coordinates></Point>');
  await assert.rejects(parseKmz(new File([await broken.generateAsync({ type: 'uint8array' })], 'incompleto.kmz')), /incompleto/);
});

test('explica archivos que no son KMZ válidos', async () => {
  await assert.rejects(parseKmz(new File(['no es zip'], 'archivo.kmz')), /no se pudo abrir el KMZ/i);
});

test('usa MIOID como código cuando es el único dato de inventario', () => {
  const block = '<Placemark><name>Usuario</name><ExtendedData><Data name="MIOID"><value>123</value></Data></ExtendedData><Point><coordinates>-79,-3</coordinates></Point></Placemark>';
  assert.equal(parsePlacemark(block, 1)?.code, 'P-123');
});
