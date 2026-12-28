import 'reflect-metadata';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { PoleSlacksService } from '../src/poles/pole-slacks.service.js';
import { PolesService } from '../src/poles/poles.service.js';
import { BoxesService } from '../src/boxes/boxes.service.js';
import { CablesService } from '../src/cables/cables.service.js';
import { ConnectionsTableService } from '../src/cables/connections-table.service.js';
import { OpticalConnectionsService } from '../src/optical-connections/optical-connections.service.js';
import { OpticalTopologyValidatorService } from '../src/optical-topology-validator/optical-topology-validator.service.js';
import { SplittersService } from '../src/splitters/splitters.service.js';
import { FibersService } from '../src/fibers/fibers.service.js';

const url = process.env.ADDITIONS_TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/additions_test' || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('ADDITIONS_TEST_DATABASE_URL debe apuntar a la base local desechable additions_test.');
}
const db = new PrismaClient({ datasourceUrl: url });
try {
  const code = `adiciones-${Date.now()}`;
  const project = await db.project.create({ data: { code, name: code } });
  const left = await db.odf.create({ data: { projectId: project.id, code: 'A', name: 'A', latitude: 0, longitude: 0 } });
  const right = await db.odf.create({ data: { projectId: project.id, code: 'B', name: 'B', latitude: 0, longitude: .002 } });
  const pole = await db.pole.create({ data: { id: `p-${code}`, projectId: project.id, code: 'P', latitude: 0, longitude: .001 } });
  const alternative = await db.pole.create({ data: { id: `q-${code}`, projectId: project.id, code: 'Q', latitude: .001, longitude: .001 } });
  const cable = await db.cable.create({ data: { projectId: project.id, code: 'C', fiberCount: 6, tubeCount: 1, fibersPerTube: 6, startNodeType: 'ODF', startNodeId: left.id, endNodeType: 'ODF', endNodeId: right.id } });
  await db.$executeRaw`UPDATE cables SET geometry = ST_GeomFromText('LINESTRING(0 0,0.001 0,0.002 0)',4326) WHERE id = ${cable.id}`;
  await db.cableConnection.createMany({ data: [
    { cableId: cable.id, sequence: 0, elementType: 'ODF', elementId: left.id, role: 'START', fiberFrom: 1, fiberTo: 6 },
    { cableId: cable.id, sequence: 1, elementType: 'ODF', elementId: right.id, role: 'END', fiberFrom: 1, fiberTo: 6 },
  ] });
  const poles = new PolesService(db as never);
  const slacks = new PoleSlacksService(db as never);
  const table = new ConnectionsTableService(db as never);
  const optical = new OpticalConnectionsService(db as never, new OpticalTopologyValidatorService(db as never), table);
  const boxes = new BoxesService(db as never, poles, table);
  const cables = new CablesService(db as never, poles, optical);
  const fibers = new FibersService(db as never);
  const splitters = new SplittersService(db as never, optical);
  assert.equal(await db.box.count({ where: { projectId: project.id } }), 0);
  const slack = await slacks.create(pole.id, { cableId: cable.id, meters: 12 });
  assert.equal((await slacks.list(pole.id)).reservations[0].available, true);
  await assert.rejects(cables.update(cable.id, { points: [{ lat: 0, lng: 0 }, { lat: Number(alternative.latitude), lng: Number(alternative.longitude) }, { lat: 0, lng: .002 }] }), /debe pasar por el poste/);
  const original = await db.$queryRaw<Array<{ geometry: string }>>`SELECT ST_AsText(geometry) AS geometry FROM cables WHERE id = ${cable.id}`;
  assert.match(original[0].geometry, /0\.001 0/);
  await db.$executeRaw`UPDATE cables SET geometry = ST_GeomFromText('LINESTRING(0 0,0.001 0.001,0.002 0)',4326) WHERE id = ${cable.id}`;
  assert.equal((await slacks.list(pole.id)).reservations[0].available, false);
  await assert.rejects(slacks.update(pole.id, slack.id, { meters: 8 }), /ya no pasa/);
  await slacks.remove(pole.id, slack.id);
  await db.$executeRaw`UPDATE cables SET geometry = ST_GeomFromText('LINESTRING(0 0,0.001 0,0.002 0)',4326) WHERE id = ${cable.id}`;
  const manga = await boxes.create({ name: 'Manga', type: 'MANGA', mangaType: 'DISTRIBUCION', lat: 0, lng: .001, cableId: cable.id });
  assert(await db.cableConnection.findFirst({ where: { cableId: cable.id, elementId: manga.id, role: 'PASS' } }));
  await assert.rejects(boxes.update(manga.id, { latitude: .0001 }), /manga conectada/);
  const splitter = await splitters.create({ boxId: manga.id, ratio: '1:16' });
  const output = splitter.ports.find((port) => port.portType === 'OUTPUT')!;
  const cable2 = await db.cable.create({ data: { projectId: project.id, code: 'C2', fiberCount: 6, tubeCount: 1, fibersPerTube: 6, startNodeType: 'MANGA', startNodeId: manga.id, endNodeType: 'ODF', endNodeId: right.id } });
  const tube = await db.fiberTube.create({ data: { cableId: cable2.id, number: 1, color: 'BLUE', fiberCapacity: 6 } });
  const fiber = await db.fiber.create({ data: { cableId: cable2.id, tubeId: tube.id, number: 1, numberInTube: 1, color: 'BLUE' } });
  const odfPort = await db.odfPort.create({ data: { odfId: right.id, number: 1 } });
  await fibers.setTerminations(fiber.id, { source: { type: 'SPLITTER_OUTPUT', entityId: output.id, boxId: manga.id, portIdentifier: '1' }, target: { type: 'ODF_PORT', entityId: odfPort.id, boxId: right.id, portIdentifier: '1' } });
  assert.equal((await splitters.calculateSplitterOccupation(splitter.id)).usedPorts, 1);
  await assert.rejects(splitters.update(splitter.id, { ratio: '1:8' }), /hilos asignados/);
  await assert.rejects(boxes.update(manga.id, { mangaType: 'EMPALME' }), /hilos asignados/);
  await assert.rejects(splitters.remove(splitter.id, true), /hilos asignados/);
  assert.equal((await db.splitter.findUniqueOrThrow({ where: { id: splitter.id } })).deletedAt, null);
  await fibers.removeTerminations(fiber.id);
  assert.equal((await splitters.calculateSplitterOccupation(splitter.id)).usedPorts, 0);
  assert.equal((await splitters.update(splitter.id, { ratio: '1:8' })).outputCount, 8);
  const converted = await boxes.update(manga.id, { mangaType: 'EMPALME' });
  assert.equal(converted.mangaType, 'EMPALME');
  assert((await db.splitter.findUniqueOrThrow({ where: { id: splitter.id } })).deletedAt);
  assert(await db.cableConnection.findFirst({ where: { cableId: cable.id, elementId: manga.id } }));
  const freeManga = await db.box.create({ data: { code: 'LIBRE', projectId: project.id, type: 'MANGA', mangaType: 'EMPALME', latitude: 0.01, longitude: 0.02 } });
  await boxes.update(freeManga.id, { latitude: 0.011 });
  const location = await db.$queryRaw<Array<{ lat: number; lng: number }>>`SELECT ST_Y(geometry) AS lat, ST_X(geometry) AS lng FROM boxes WHERE id = ${freeManga.id}`;
  assert.equal(location[0].lat, 0.011);
  assert.equal(location[0].lng, 0.02);
  console.log('OK: reserva sin caja, trazado protegido, reserva antigua, manga, conexiones y splitter asignado');
} finally { await db.$disconnect(); }
