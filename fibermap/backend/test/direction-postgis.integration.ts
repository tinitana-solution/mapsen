import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
import { FibersService } from '../src/fibers/fibers.service.js';
import { ConnectionsTableService } from '../src/cables/connections-table.service.js';
import { OpticalConnectionsService } from '../src/optical-connections/optical-connections.service.js';
import { OpticalTopologyValidatorService } from '../src/optical-topology-validator/optical-topology-validator.service.js';
import { TraceService } from '../src/trace/trace.service.js';

// Solo se ejecuta contra una base local desechable preparada con prisma db push.
const url = process.env.DIRECTION_TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/direction_test' || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('DIRECTION_TEST_DATABASE_URL debe apuntar a la base local desechable direction_test');
}
const db = new PrismaClient({ datasourceUrl: url });
try {
  const project = await db.project.create({ data: { code: `dir-${Date.now()}`, name: 'Dirección' } });
  const boxes = await Promise.all(['A', 'B'].map((code) => db.box.create({ data: { code, projectId: project.id, type: 'MANGA', mangaType: 'DISTRIBUCION', latitude: 0, longitude: 0, capacity: 8 } })));
  const splitters = await Promise.all(boxes.map((box) => db.splitter.create({ data: { code: `S-${box.code}`, projectId: project.id, boxId: box.id, ratio: '1:8', splitterType: 'BALANCED', ports: { create: [{portType: 'INPUT', number: 1}, {portType: 'OUTPUT', number: 1}, {portType: 'OUTPUT', number: 2}] } }, include: { ports: true } })));
  const cable = await db.cable.create({ data: { code: 'C', projectId: project.id, fiberCount: 2, tubeCount: 1, fibersPerTube: 2, startNodeType: 'MANGA', startNodeId: boxes[0].id, endNodeType: 'MANGA', endNodeId: boxes[1].id } });
  const tube = await db.fiberTube.create({ data: { cableId: cable.id, number: 1, color: 'BLUE', fiberCapacity: 2 } });
  const fibers = await Promise.all([1, 2].map((number) => db.fiber.create({ data: { cableId: cable.id, tubeId: tube.id, number, numberInTube: number, color: 'BLUE' } })));
  await db.cableConnection.createMany({ data: boxes.map((box, index) => ({ cableId: cable.id, sequence: index, elementType: 'MANGA', elementId: box.id, role: index ? 'END' : 'START', fiberFrom: 1, fiberTo: 2 })) });
  const service = new FibersService(db as never);
  const table = new ConnectionsTableService(db as never);
  const optical = new OpticalConnectionsService(db as never, new OpticalTopologyValidatorService(db as never), table);
  const port = (boxIndex: number, type: string, number = 1) => splitters[boxIndex].ports.find((p) => p.portType === type && p.number === number)!;
  const terminal = (boxIndex: number, type: 'INPUT' | 'OUTPUT', number = 1) => ({ type: `SPLITTER_${type}`, entityId: port(boxIndex, type, number).id, boxId: boxes[boxIndex].id, portIdentifier: `${type} ${number}` });
  const source = terminal(0, 'OUTPUT'); const target = terminal(1, 'INPUT');
  const options = await service.assignmentOptions(cable.id);
  assert(options.source.some((item) => item.type === 'SPLITTER_OUTPUT'));
  assert(!options.source.some((item) => item.type === 'SPLITTER_INPUT'));
  assert(options.target.some((item) => item.type === 'SPLITTER_INPUT'));
  assert(!options.target.some((item) => item.type === 'SPLITTER_OUTPUT'));
  await assert.rejects(service.setTerminations(fibers[0].id, { source: terminal(0, 'INPUT'), target }), /sale de una salida/);
  await assert.rejects(service.setTerminations(fibers[0].id, { source: {...source, entityId: port(0, 'INPUT').id}, target }), /puerto de splitter seleccionado/);
  await assert.rejects(service.setTerminations(fibers[0].id, { source, target: {...target, entityId: port(1, 'OUTPUT').id} }), /puerto de splitter seleccionado/);
  assert.equal(await db.opticalTermination.count({ where: { boxId: { in: boxes.map((box) => box.id) } } }), 0, 'una asignación inválida revierte las terminaciones creadas');
  await db.splitterPort.update({ where: { id: source.entityId }, data: { status: 'RESERVED' } });
  await assert.rejects(service.setTerminations(fibers[0].id, { source, target }), /no está disponible/);
  await db.splitterPort.update({ where: { id: source.entityId }, data: { status: 'FREE' } });
  const results = await Promise.allSettled(fibers.map((fiber) => service.setTerminations(fiber.id, { source, target })));
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(await db.fiberSegment.count({ where: { status: 'ACTIVE', fiberId: { in: fibers.map((fiber) => fiber.id) } } }), 1);
  const segment = await db.fiberSegment.findFirstOrThrow({ where: { fiberId: { in: fibers.map((fiber) => fiber.id) } } });
  const other = fibers.find((fiber) => fiber.id !== segment.fiberId)!;
  const first = await table.build('MANGA', boxes[0].id);
  const last = await table.build('MANGA', boxes[1].id);
  assert(first.terminals.find((item) => item.key === `SPLITTER_OUTPUT:${source.entityId}`)?.fibers.some((item) => item.fiberId === segment.fiberId && item.assigned));
  assert(last.terminals.find((item) => item.key === `SPLITTER_INPUT:${target.entityId}`)?.fibers.some((item) => item.fiberId === segment.fiberId && item.assigned));
  await assert.rejects(optical.createFiberLink({ deviceType: 'MANGA', deviceId: boxes[0].id, fiberId: other.id, terminalKey: `SPLITTER_OUTPUT:${source.entityId}` }), /asignado a un hilo/);
  await assert.rejects(optical.createFiberLink({ deviceType: 'MANGA', deviceId: boxes[0].id, fiberId: segment.fiberId, terminalKey: `SPLITTER_OUTPUT:${port(0, 'OUTPUT', 2).id}` }), /asignación en el inspector/);
  await assert.rejects(optical.findOrCreateTerminationId('SPLITTER_INPUT', source.entityId, boxes[0].id), /no es válido/);
  await assert.rejects(service.setTerminations(other.id, { source, target, configuration: { label: 'No debe guardarse' } }), /ya está asignado/);
  assert.notEqual((await db.fiber.findUniqueOrThrow({ where: { id: other.id } })).label, 'No debe guardarse');
  await service.setTerminations(segment.fiberId, { source, target, configuration: { label: 'Servicio asignado' } });
  assert.equal((await db.fiber.findUniqueOrThrow({ where: { id: segment.fiberId } })).label, 'Servicio asignado');
  const odf = await db.odf.create({ data: { projectId: project.id, code: 'ODF', name: 'ODF', latitude: 0, longitude: 0, capacity: 8 } });
  const odfPort = await db.odfPort.create({ data: { odfId: odf.id, number: 3 } });
  const boxPort = await db.boxPort.create({ data: { boxId: boxes[1].id, number: 1, type: 'EMPALME' } });
  const cable2 = await db.cable.create({ data: { code: 'C2', projectId: project.id, fiberCount: 1, tubeCount: 1, fibersPerTube: 1, startNodeType: 'ODF', startNodeId: odf.id, endNodeType: 'MANGA', endNodeId: boxes[1].id } });
  const tube2 = await db.fiberTube.create({ data: { cableId: cable2.id, number: 1, color: 'BLUE', fiberCapacity: 1 } });
  const fiber2 = await db.fiber.create({ data: { cableId: cable2.id, tubeId: tube2.id, number: 1, numberInTube: 1, color: 'BLUE' } });
  await db.cableConnection.createMany({ data: [
    { cableId: cable2.id, sequence: 0, elementType: 'ODF', elementId: odf.id, role: 'START', fiberFrom: 1, fiberTo: 1 },
    { cableId: cable2.id, sequence: 1, elementType: 'MANGA', elementId: boxes[1].id, role: 'END', fiberFrom: 1, fiberTo: 1 },
  ] });
  await service.setTerminations(fiber2.id, { source: { type: 'ODF_PORT', entityId: odfPort.id, boxId: odf.id, portIdentifier: '3' }, target: { type: 'BOX_PORT', entityId: boxPort.id, boxId: boxes[1].id, portIdentifier: '1' } });
  const odfTable = await table.build('ODF', odf.id, 8);
  assert(odfTable.terminals.find((item) => item.key === 'ODF_PORT:3')?.fibers.some((item) => item.fiberId === fiber2.id && item.assigned));
  assert(!odfTable.terminals.find((item) => item.key === 'ODF_PORT:1')?.fibers.some((item) => item.fiberId === fiber2.id));
  await assert.rejects(optical.createFiberLink({ deviceType: 'ODF', deviceId: odf.id, fiberId: fiber2.id, terminalKey: 'ODF_PORT:1' }), /asignación en el inspector/);
  const outbound = await db.cable.create({ data: { code: 'C3', projectId: project.id, fiberCount: 1, tubeCount: 1, fibersPerTube: 1, startNodeType: 'MANGA', startNodeId: boxes[1].id, endNodeType: 'ODF', endNodeId: odf.id } });
  const outTube = await db.fiberTube.create({ data: { cableId: outbound.id, number: 1, color: 'BLUE', fiberCapacity: 1 } });
  const outFiber = await db.fiber.create({ data: { cableId: outbound.id, tubeId: outTube.id, number: 1, numberInTube: 1, color: 'BLUE' } });
  await db.cableConnection.createMany({ data: [
    { cableId: outbound.id, sequence: 0, elementType: 'MANGA', elementId: boxes[1].id, role: 'START', fiberFrom: 1, fiberTo: 1 },
    { cableId: outbound.id, sequence: 1, elementType: 'ODF', elementId: odf.id, role: 'END', fiberFrom: 1, fiberTo: 1 },
  ] });
  await optical.createFiberLink({ deviceType: 'MANGA', deviceId: boxes[1].id, fiberId: outFiber.id, terminalKey: `SPLITTER_OUTPUT:${port(1, 'OUTPUT').id}` });
  const trace = await new TraceService(db as never, table).traceDevice('box', boxes[0].id, segment.fiberId);
  assert(trace.fibers[0].steps.some((step) => step.how === 'splitter' && step.fiberId === outFiber.id));
  assert.equal((await service.removeTerminations(segment.fiberId)).removed, true);
  assert.equal((await service.removeTerminations(segment.fiberId)).removed, false);
  assert(!(await table.build('MANGA', boxes[0].id)).terminals.find((item) => item.key === `SPLITTER_OUTPUT:${source.entityId}`)?.fibers.some((item) => item.fiberId === segment.fiberId));
  await service.setTerminations(segment.fiberId, { source, target });
  assert.equal(await db.fiberSegment.count({ where: { fiberId: segment.fiberId, status: 'ACTIVE' } }), 1);
  await service.removeTerminations(segment.fiberId);
  await optical.createFiberLink({ deviceType: 'MANGA', deviceId: boxes[0].id, fiberId: other.id, terminalKey: `SPLITTER_OUTPUT:${source.entityId}` });
  console.log('OK: dirección, tipos reales, puertos reservados, rollback, concurrencia, tablas y ocupación cruzada trazabilidad y liberación de puertos');
} finally { await db.$disconnect(); }
