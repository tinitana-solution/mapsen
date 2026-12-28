import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { PolesService } from '../src/poles/poles.service.js';

// Solo contra una base local desechable preparada con prisma db push.
const url = process.env.KMZ_TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/kmz_test' || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('KMZ_TEST_DATABASE_URL debe apuntar a la base local desechable kmz_test');
}
const apiUrl = process.env.KMZ_TEST_API_URL;
if (apiUrl && apiUrl !== 'http://127.0.0.1:56151') throw new Error('La API debe ser local en el puerto de prueba 56151');
const db = new PrismaClient({ datasourceUrl: url });
try {
  const project = await db.project.findFirst() ?? await db.project.create({ data: { code: 'KMZ-TEST', name: 'Prueba KMZ' } });
  const service = new PolesService(db as never);
  const testLongitude = -79 + (Date.now() % 1_000_000) / 10_000_000;
  const pole = (code: string, latitude: number, longitude = testLongitude) => ({ code, name: code, latitude, longitude });
  const base = `P-${Date.now()}`;
  const latitude = -3 - (Date.now() % 100000) / 1_000_000;
  assert.deepEqual(await service.importFromKmz({ poles: [pole(base, latitude)] }), { imported: 1, skipped: 0 });
  assert.deepEqual(await service.importFromKmz({ poles: [pole(base, latitude - 0.01)] }), { imported: 1, skipped: 0 });
  assert.deepEqual(await service.importFromKmz({ poles: [pole(base, latitude - 0.02)] }), { imported: 1, skipped: 0 });
  const created = await db.pole.findMany({ where: { projectId: project.id, code: { startsWith: base } }, orderBy: { code: 'asc' } });
  assert.deepEqual(created.map((item) => item.code), [base, `${base}-2`, `${base}-3`]);
  assert.deepEqual(await service.importFromKmz({ poles: [pole('Repetido', latitude), pole('Repetido', latitude - 0.01)] }), { imported: 0, skipped: 2 });
  const parallel = await Promise.all([service.importFromKmz({ poles: [pole('Concurrente', latitude - 1)] }), service.importFromKmz({ poles: [pole('Concurrente', latitude - 1)] })]);
  assert.equal(parallel.reduce((total, item) => total + item.imported, 0), 1);
  assert.equal(parallel.reduce((total, item) => total + item.skipped, 0), 1);
  const brokenClient = {
    project: db.project,
    $transaction: (fn: (tx: unknown) => Promise<unknown>, options: object) => db.$transaction((tx) => fn(new Proxy(tx, {
      get(target, key, receiver) { return key === '$executeRaw' ? () => Promise.reject(new Error('geometría de prueba')) : Reflect.get(target, key, receiver); },
    })), options),
  };
  await assert.rejects(new PolesService(brokenClient as never).importFromKmz({ poles: [pole('Rollback', latitude - 1.1)] }), /geometría de prueba/);
  assert.equal(await db.pole.count({ where: { projectId: project.id, latitude: latitude - 1.1 } }), 0);
  const legacyId = `legacy-${Date.now()}`;
  await db.pole.create({ data: { id: legacyId, projectId: project.id, code: legacyId, latitude: latitude - 3.5, longitude: testLongitude } });
  assert.deepEqual(await service.importFromKmz({ poles: [pole('Legacy', latitude - 3.5)] }), { imported: 0, skipped: 1 });
  const repaired = await db.$queryRaw<Array<{ has_geometry: boolean }>>`SELECT geometry IS NOT NULL AS has_geometry FROM poles WHERE id = ${legacyId}`;
  assert.equal(repaired[0].has_geometry, true);
  if (apiUrl) {
    const role = await db.role.upsert({ where: { name: 'ADMIN' }, update: {}, create: { name: 'ADMIN' } });
    const email = `kmz-${Date.now()}@test.local`;
    await db.user.create({ data: { name: 'Prueba KMZ', email, passwordHash: await bcrypt.hash('prueba-local', 4), roles: { connect: { id: role.id } } } });
    const login = await fetch(`${apiUrl}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'prueba-local' }) });
    const loginBody = await login.text();
    assert(login.ok, `El inicio de sesión de prueba falló: ${login.status}`);
    const { accessToken } = JSON.parse(loginBody) as { accessToken: string };
    const unauthenticated = await fetch(`${apiUrl}/poles/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ poles: [pole('Sin permiso', latitude - 3)] }) });
    assert.equal(unauthenticated.status, 401);
    const viewerRole = await db.role.upsert({ where: { name: 'VIEWER' }, update: {}, create: { name: 'VIEWER' } });
    const viewerEmail = `kmz-viewer-${Date.now()}@test.local`;
    await db.user.create({ data: { name: 'Visualizador KMZ', email: viewerEmail, passwordHash: await bcrypt.hash('prueba-local', 4), roles: { connect: { id: viewerRole.id } } } });
    const viewerLogin = await fetch(`${apiUrl}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: viewerEmail, password: 'prueba-local' }) });
    assert(viewerLogin.ok);
    const viewerToken = (await viewerLogin.json() as { accessToken: string }).accessToken;
    const forbidden = await fetch(`${apiUrl}/poles/import`, { method: 'POST', headers: { authorization: `Bearer ${viewerToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ poles: [pole('Sin permiso', latitude - 3)] }) });
    assert.equal(forbidden.status, 403);
    assert.equal(await db.pole.count({ where: { projectId: project.id, code: 'Sin-permiso' } }), 0);
    // KMZ completo: leer el archivo con el código del navegador y enviar sus puntos a la API.
    const frontendRequire = createRequire(new URL('../../frontend/package.json', import.meta.url));
    const JSZip = frontendRequire('jszip');
    const { parseKmz } = await import('../../frontend/src/lib/kmz.ts');
    const archive = new JSZip();
    const firstLat = latitude - 4;
    const inventoryCode = `INVENTARIO-${Date.now()}`;
    archive.file('doc.kml', `<kml><Document><Placemark><ExtendedData><Data name="CODIGOELEMENTO"><value>${inventoryCode}</value></Data><Data name="Subtipo"><value>Madera</value></Data></ExtendedData><Point><coordinates>${testLongitude},${firstLat}</coordinates></Point></Placemark><Placemark><name>Poste KMZ</name><MultiGeometry><Point><coordinates>${testLongitude},${firstLat - 0.01}</coordinates></Point><Point><coordinates>${testLongitude},${firstLat - 0.02}</coordinates></Point></MultiGeometry></Placemark><Placemark><LineString/></Placemark></Document></kml>`);
    const parsed = await parseKmz(new File([await archive.generateAsync({ type: 'uint8array' })], 'prueba.kmz'));
    assert.equal(parsed.poles.length, 3);
    assert.equal(parsed.ignored, 1);
    const importedArchive = await fetch(`${apiUrl}/poles/import`, { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ poles: parsed.poles }) });
    assert.equal(importedArchive.status, 201);
    assert.deepEqual(await importedArchive.json(), { imported: 3, skipped: 0 });
    assert.equal((await db.pole.findFirstOrThrow({ where: { projectId: project.id, code: `P-${inventoryCode}` } })).material, 'MADERA');
    const mapUrl = `${apiUrl}/poles?west=${testLongitude - 0.001}&east=${testLongitude + 0.001}&south=${firstLat - 0.001}&north=${firstLat + 0.001}`;
    const mapResult = await fetch(mapUrl, { headers: { authorization: `Bearer ${accessToken}` } });
    assert(mapResult.ok);
    assert((await mapResult.json() as Array<{ code: string }>).some((item) => item.code === `P-${inventoryCode}`));
    const rows = Array.from({ length: 2000 }, (_, index) => pole('Lote', latitude - 2 - index / 100_000));
    const response = await fetch(`${apiUrl}/poles/import`, { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ poles: rows }) });
    const body = await response.json() as { imported: number; skipped: number };
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.deepEqual(body, { imported: 2000, skipped: 0 });
    const repeat = await fetch(`${apiUrl}/poles/import`, { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ poles: rows }) });
    assert.deepEqual(await repeat.json(), { imported: 0, skipped: 2000 });
  }
  const missing = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM poles WHERE "projectId" = ${project.id} AND geometry IS NULL`;
  assert.equal(Number(missing[0].count), 0);
  console.log('OK: lotes, códigos repetidos, reintentos, concurrencia, geometría y rollback' + (apiUrl ? ', incluidos 2000 postes por la API' : ''));
} finally { await db.$disconnect(); }
