import assert from 'node:assert/strict';
import test from 'node:test';
import type { BoardTerminal } from '../src/components/FiberContinuityBoard';
import {
  splitterFiguresFor, splitterLinesFor, splitterLinkId, splitterPath, splitterPortLabel, splitterSelection,
} from '../src/lib/splitterDiagram.ts';

function port(index: number, splitterId = 's1'): BoardTerminal {
  const kind = index === 0 ? 'INPUT' : 'OUTPUT';
  return {
    key: `SPLITTER_${kind}:${splitterId}-${index}`,
    group: 'Splitter SPL (1:16)',
    splitter: { id: splitterId, name: 'Centro', code: 'SPL', ratio: '1:16' },
    label: index === 0 ? 'SPL · Puerto entrada 1' : `SPL · Puerto salida ${index}`,
    status: 'USED',
    fibers: [{ fiberId: `f${index}`, number: index + 1, cableId: 'cable', cableCode: 'FO-1', color: index ? 'RED' : 'BLUE' }],
    connectionIds: [`connection-${splitterId}-${index}`],
  };
}

const fibers = new Map(Array.from({ length: 17 }, (_, n) => [`f${n}`, n]));

test('agrupa por ID aunque se repita el nombre y mantiene la numeración de 1 a 16', () => {
  const ports = Array.from({ length: 17 }, (_, i) => port(16 - i));
  const [first, second] = splitterFiguresFor([...ports, port(0, 's2'), port(1, 's2'), { ...port(2), key: 'BOX_PORT:2' }]);
  assert.equal(first.input?.key, port(0).key);
  assert.deepEqual(first.outputs.map(item => item.key), ports.slice(0, 16).reverse().map(item => item.key));
  assert.equal(second.outputs.length, 1);
});

test('solo traza fusiones guardadas con un extremo visible, sin inventar conexiones por estado o por número', () => {
  const free = { ...port(2), status: 'FREE', connectionIds: [], fibers: [] };
  const noLink = { ...port(3), connectionIds: [] };
  const peer = { ...port(4), fibers: [], peers: ['Puerto DROP 1'] };
  const figures = splitterFiguresFor([port(0), port(1), free, noLink, peer, port(18)]);
  const lines = splitterLinesFor(figures, fibers, fibers);
  assert.deepEqual(lines.map(line => [line.fiberKey, line.connectionId, line.color]), [
    ['IN:f0', 'connection-s1-0', 'BLUE'],
    ['OUT:f1', 'connection-s1-1', 'RED'],
  ]);
  assert.match(splitterPortLabel(peer), /Puerto DROP 1/);
  assert.match(splitterPortLabel(free), /libre/);
  assert.match(lines[1].label, /salida 1 · FO-1 · hilo 2/);
});

test('respeta enlaces de cables trazados en sentido inverso y conserva el ID real al borrar', () => {
  const output = port(1);
  output.fibers[0].linkId = 'explicit-id';
  output.connectionIds = ['other-id', 'explicit-id'];
  const lines = splitterLinesFor(splitterFiguresFor([port(0), output]), new Map([['f1', 1]]), new Map([['f0', 0]]));
  assert.deepEqual(lines.map(line => line.fiberKey), ['OUT:f0', 'IN:f1']);
  assert.equal(lines[1].connectionId, 'explicit-id');
  assert.equal(splitterLinkId({ ...port(2), connectionIds: ['a', 'b'] }), undefined);
});

test('separa las 16 salidas en trazos ortogonales y llega a la punta inferior de entrada', () => {
  const figures = splitterFiguresFor(Array.from({ length: 17 }, (_, n) => port(n)));
  const [feed, ...lines] = splitterLinesFor(figures, fibers, fibers);
  const paths = lines.map(line => splitterPath(line, { x: 560, y: 100 }, { x: 770, y: 240 }));
  assert.equal(new Set(paths).size, 16);
  assert.ok(paths.every(path => /^M 560 100 V [\d.]+ H [\d.]+ V 240 H 770$/.test(path)));
  assert.match(splitterPath(feed, { x: 520, y: 280 }, { x: 360, y: 80 }), /^M 520 280 V 304 H [\d.]+ V 80 H 360$/);
});

test('resaltar la entrada abarca sus salidas y resaltar una salida aísla esa rama', () => {
  const [feed, left, right] = [port(0), port(1), port(2)];
  const figures = splitterFiguresFor([feed, left, right, port(1, 's2')]);
  assert.deepEqual([...splitterSelection(figures, feed.key)!.keys], [feed.key, left.key, right.key]);
  assert.deepEqual([...splitterSelection(figures, right.key)!.keys], [feed.key, right.key]);
  assert.equal(splitterSelection(splitterFiguresFor([feed, left]), right.key), null);
  assert.deepEqual([...splitterSelection(splitterFiguresFor([right]), right.key)!.keys], [right.key]);
});
