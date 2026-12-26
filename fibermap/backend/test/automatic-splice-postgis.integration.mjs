// Ejecutar con node --import tsx en una base PostGIS local desechable sangrado_test,
// después de sincronizar el esquema Prisma. No utiliza datos del proyecto real.
import { PrismaClient } from '@prisma/client';
import assert from 'node:assert/strict';
import { OpticalConnectionsService } from '../src/optical-connections/optical-connections.service.ts';
import { OpticalTopologyValidatorService } from '../src/optical-topology-validator/optical-topology-validator.service.ts';
import { ConnectionsTableService } from '../src/cables/connections-table.service.ts';

const url = process.env.SANGRADO_TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/sangrado_test' || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw Error('SANGRADO_TEST_DATABASE_URL debe apuntar a la base local de prueba sangrado_test.');
}
const db = new PrismaClient({ datasourceUrl: url });
const service = new OpticalConnectionsService(db, new OpticalTopologyValidatorService(db), new ConnectionsTableService(db));
async function fixture(project, suffix) {
  const box = await db.box.create({ data: { code: `MG-${suffix}`, type: 'MANGA', mangaType: 'EMPALME', projectId: project.id, latitude: 0, longitude: 0, capacity: 8 } });
  const sides = [];
  for (const [name, role] of [['IN', 'END'], ['OUT', 'START']]) {
    const cable = await db.cable.create({ data: { code: `${name}-${suffix}`, projectId: project.id, fiberCount: 6, tubeCount: 1, fibersPerTube: 6 } });
    const tube = await db.fiberTube.create({ data: { cableId: cable.id, number: 1, color: 'BLUE', fiberCapacity: 6 } });
    const fibers = [];
    for (const number of [1, 2]) fibers.push(await db.fiber.create({ data: { cableId: cable.id, tubeId: tube.id, number, numberInTube: number, color: 'BLUE' } }));
    await db.cableConnection.create({ data: { cableId: cable.id, sequence: 0, elementType: 'MANGA', elementId: box.id, role, fiberFrom: 1, fiberTo: 2 } });
    sides.push({ cable, fibers });
  }
  const ports = [];
  for (const number of [1, 2]) ports.push(await db.boxPort.create({ data: { boxId: box.id, number, type: 'EMPALME' } }));
  return { box, input: sides[0], output: sides[1], ports };
}
try {
  const project = await db.project.create({ data: { code: `auto-test-${Date.now()}`, name: 'Prueba aislada' } });
  {
    const f = await fixture(project, 'manual');
    await service.createFiberLink({ deviceType: 'MANGA', deviceId: f.box.id, fiberId: f.output.fibers[0].id, terminalKey: `BOX_PORT:${f.ports[0].id}` });
    const extra = await db.boxPort.create({ data: { boxId: f.box.id, number: 3, type: 'EMPALME' } });
    await assert.rejects(service.create({ boxId: f.box.id, sourceType: 'BOX_PORT', sourceId: f.ports[1].id, targetType: 'BOX_PORT', targetId: extra.id, sourceFiberId: f.output.fibers[0].id }), /ya tiene una conexión/);
    const result = await service.assignCablePorts(f.output.cable.id);
    assert.equal(result.assignedPorts, 1);
    const direct = await db.opticalConnection.findMany({ where: { connectionType: 'DIRECT', deletedAt: null, sourceTermination: { boxId: f.box.id } } });
    assert.deepEqual(direct.map((item) => [item.sourceFiberId, item.targetFiberId]), [[f.input.fibers[1].id, f.output.fibers[1].id]]);
    console.log('OK se conserva un hilo de salida ya conectado manualmente');
  }
  {
    const f = await fixture(project, 'ports');
    await service.create({ boxId: f.box.id, sourceType: 'BOX_PORT', sourceId: f.ports[0].id, targetType: 'BOX_PORT', targetId: f.ports[1].id, sourceFiberId: f.input.fibers[0].id, targetFiberId: f.output.fibers[1].id });
    await assert.rejects(service.createFiberSplice({ deviceType: 'MANGA', deviceId: f.box.id, sourceFiberId: f.input.fibers[0].id, targetFiberId: f.output.fibers[0].id }), /entrada ya está conectado/);
    await assert.rejects(service.createFiberSplice({ deviceType: 'MANGA', deviceId: f.box.id, sourceFiberId: f.input.fibers[1].id, targetFiberId: f.output.fibers[1].id }), /salida ya recibe/);
    const extra = await db.boxPort.create({ data: { boxId: f.box.id, number: 3, type: 'EMPALME' } });
    await assert.rejects(service.createFiberLink({ deviceType: 'MANGA', deviceId: f.box.id, fiberId: f.input.fibers[0].id, terminalKey: `BOX_PORT:${extra.id}` }), /ya está en otro puerto/);
    const result = await service.assignCablePorts(f.output.cable.id);
    assert.equal(result.assignedPorts, 0);
    console.log('OK se respetan hilos declarados en conexiones entre puertos');
  }
  {
    const f = await fixture(project, 'concurrent');
    const results = await Promise.all([service.assignCablePorts(f.output.cable.id), service.assignCablePorts(f.output.cable.id)]);
    assert.deepEqual(results.map((item) => item.assignedPorts).sort(), [0, 2]);
    assert.equal(await db.opticalConnection.count({ where: { connectionType: 'DIRECT', deletedAt: null, sourceTermination: { boxId: f.box.id } } }), 2);
    console.log('OK solicitudes simultáneas no duplican empalmes');
  }
} finally {
  await db.$disconnect();
}
