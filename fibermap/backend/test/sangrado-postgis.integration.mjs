import { PrismaClient } from '@prisma/client';
import { OpticalConnectionsService } from '../dist/optical-connections/optical-connections.service.js';
import { OpticalTopologyValidatorService } from '../dist/optical-topology-validator/optical-topology-validator.service.js';
import { ConnectionsTableService } from '../dist/cables/connections-table.service.js';
import { BoxesService } from '../dist/boxes/boxes.service.js';
import { SplittersService } from '../dist/splitters/splitters.service.js';
import { TraceService } from '../dist/trace/trace.service.js';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';

// Ejecutar tras compilar el backend, con una base PostGIS local desechable llamada sangrado_test
// cuyo esquema Prisma ya esté creado. La API local opcional se ejecuta en el puerto 56141.
const url = process.env.SANGRADO_TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/sangrado_test' || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('SANGRADO_TEST_DATABASE_URL debe apuntar a una base local de prueba llamada sangrado_test.');
}
const apiUrl = process.env.SANGRADO_TEST_API_URL;
if (apiUrl && apiUrl !== 'http://127.0.0.1:56141') throw new Error('La API de prueba debe ejecutarse localmente en 127.0.0.1:56141.');
const db = new PrismaClient({ datasourceUrl: url });
try {
  const code = `prueba-${Date.now()}`;
  let token;
  if (apiUrl) {
    const role=await db.role.upsert({where:{name:'ADMIN'},update:{},create:{name:'ADMIN'}});
    const email=`${code}@test.local`;
    await db.user.create({data:{name:'Prueba',email,passwordHash:await bcrypt.hash('prueba-local',4),roles:{connect:{id:role.id}}}});
    const response=await fetch(`${apiUrl}/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:'prueba-local'})});
    if (!response.ok) throw Error(`No se pudo iniciar sesión de prueba: ${response.status} ${await response.text()}`);
    token=(await response.json()).accessToken;
  }
  const request = async (path, method='GET', body) => {
    const response=await fetch(`${apiUrl}${path}`,{method,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},...(body ? {body:JSON.stringify(body)} : {})});
    const value=await response.json();
    if (!response.ok) throw Error(value.message || `HTTP ${response.status}`);
    return value;
  };
  const project = await db.project.create({ data: { code, name: code } });
  const odf = await db.odf.create({ data: { code: 'ODF', name: 'ODF', projectId: project.id, latitude: 0, longitude: 0 } });
  const nap = await db.box.create({ data: { code: 'NAP', type: 'NAP', projectId: project.id, latitude: 0, longitude: 0.002 } });
  const cable = await db.cable.create({ data: { code: 'F-1', projectId: project.id, fiberCount: 6, tubeCount: 1, fibersPerTube: 6, startNodeType: 'ODF', startNodeId: odf.id, endNodeType: 'NAP', endNodeId: nap.id } });
  await db.$executeRaw`UPDATE cables SET geometry = ST_GeomFromText('LINESTRING(0 0,0.002 0)', 4326) WHERE id = ${cable.id}`;
  const tube = await db.fiberTube.create({ data: { cableId: cable.id, number: 1, color: 'BLUE', fiberCapacity: 6 } });
  const fibers=[];
  for (let n=1;n<=6;n++) fibers.push(await db.fiber.create({ data:{cableId:cable.id,tubeId:tube.id,number:n,numberInTube:n,color:'BLUE'} }));
  await db.cableConnection.createMany({data:[
    {cableId:cable.id,sequence:0,elementType:'ODF',elementId:odf.id,role:'START',fiberFrom:1,fiberTo:6},
    {cableId:cable.id,sequence:1,elementType:'NAP',elementId:nap.id,role:'END',fiberFrom:1,fiberTo:6},
  ]});
  const table = new ConnectionsTableService(db);
  const optical = new OpticalConnectionsService(db,new OpticalTopologyValidatorService(db),table);
  const boxes = new BoxesService(db,{},table);
  const splitters = new SplittersService(db,optical);
  const trace = new TraceService(db,table);
  const boxDto={name:'MANGA',type:'MANGA',mangaType:'DISTRIBUCION',capacity:12,lat:0,lng:0.001,cableId:cable.id};
  const manga = apiUrl ? await request('/boxes','POST',boxDto) : await boxes.create(boxDto);
  const stop=await db.cableConnection.findFirst({where:{cableId:cable.id,elementId:manga.id}});
  assert.equal(stop.role,'PASS');
  const path=await db.$queryRaw`SELECT ST_AsText(geometry) AS geom FROM cables WHERE id=${cable.id}`;
  assert.match(path[0].geom,/0\.001 0/);
  console.log('OK manga de distribución insertada sobre la geometría PostGIS');
  const createSplitter = () => apiUrl ? request('/splitters','POST',{boxId:manga.id,ratio:'1:8'}) : splitters.create({boxId:manga.id,ratio:'1:8'});
  const createLink = (dto) => apiUrl ? request('/optical-connections/fiber-link','POST',dto) : optical.createFiberLink(dto);
  const createRoute = (dto) => apiUrl ? request('/optical-connections/fiber-splitter-route','POST',dto) : optical.createFiberSplitterRoute(dto);
  const createSplice = (dto) => apiUrl ? request('/optical-connections/fiber-splice','POST',dto) : optical.createFiberSplice(dto);
  const remove = (id) => apiUrl ? request(`/optical-connections/${id}`,'DELETE') : optical.remove(id);
  const traceFiber = (type,id,fiberId) => apiUrl ? request(`/trace/${type}/${id}?fiberId=${fiberId}`) : trace.traceDevice(type,id,fiberId);
  const a=await createSplitter();
  const ai=a.ports.find(p=>p.portType==='INPUT');
  const ao=a.ports.find(p=>p.portType==='OUTPUT');
  await createLink({deviceType:'MANGA',deviceId:manga.id,fiberId:fibers[0].id,terminalKey:`SPLITTER_INPUT:${ai.id}`});
  await createRoute({deviceId:manga.id,targetFiberId:fibers[1].id,splitterInputPortId:ai.id,splitterOutputPortId:ao.id});
  const direct=await createSplice({deviceType:'MANGA',deviceId:manga.id,sourceFiberId:fibers[2].id,targetFiberId:fibers[0].id});
  let forward=(await traceFiber('odf',odf.id,fibers[0].id)).fibers[0].steps;
  assert(forward.some(step=>step.how==='splitter' && step.fiberId===fibers[1].id));
  assert(!forward.some(step=>step.deviceId===nap.id && step.fiberId===fibers[0].id));
  let reverse=(await traceFiber('box',nap.id,fibers[0].id)).fibers[0].steps;
  assert(reverse.some(step=>step.how==='splice' && step.fiberId===fibers[2].id));
  const uncut=(await traceFiber('odf',odf.id,fibers[3].id)).fibers[0].steps;
  assert(uncut.some(step=>step.deviceId===nap.id && step.fiberId===fibers[3].id));
  console.log('OK sangrado selectivo: splitter, otro extremo empalmado y fibra sin alterar');
  await remove(direct.id);
  const b=await createSplitter();
  const bi=b.ports.find(p=>p.portType==='INPUT'); const bo=b.ports.find(p=>p.portType==='OUTPUT');
  await createRoute({deviceId:manga.id,sourceFiberId:fibers[2].id,targetFiberId:fibers[0].id,splitterInputPortId:bi.id,splitterOutputPortId:bo.id});
  forward=(await traceFiber('odf',odf.id,fibers[0].id)).fibers[0].steps;
  reverse=(await traceFiber('box',nap.id,fibers[0].id)).fibers[0].steps;
  assert(forward.some(step=>step.how==='splitter' && step.fiberId===fibers[1].id));
  assert(reverse.some(step=>step.how==='splitter' && step.fiberId===fibers[2].id));
  console.log('OK trazabilidad independiente por ambos lados y splitters');
  const c=await createSplitter();
  const ci=c.ports.find(p=>p.portType==='INPUT'); const outputs=c.ports.filter(p=>p.portType==='OUTPUT');
  await createLink({deviceType:'MANGA',deviceId:manga.id,fiberId:fibers[5].id,terminalKey:`SPLITTER_OUTPUT:${outputs[0].id}`});
  await assert.rejects(createRoute({deviceId:manga.id,sourceFiberId:fibers[5].id,targetFiberId:fibers[4].id,splitterInputPortId:ci.id,splitterOutputPortId:outputs[1].id}),/deben ser distintos/);
  console.log('OK no se crea un lazo con el mismo hilo en el splitter');
} finally { await db.$disconnect(); }
