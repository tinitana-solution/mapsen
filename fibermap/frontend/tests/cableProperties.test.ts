import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Vite transforma el JSX y los estilos del mismo componente que usa el mapa.
const vite = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { default: Panel } = await vite.ssrLoadModule('/src/components/CablePropertiesPanel.tsx');

function render({ color, preview, canEdit = true }: { color?: string; preview?: string; canEdit?: boolean }) {
  const cable = { id: 'a', code: 'FO-11', fiberCount: 24, calculatedLengthMeters: '110.3', status: 'ACTIVE', color };
  return renderToStaticMarkup(createElement(Panel, { cable, preview, canEdit }));
}

test('muestra datos de la fibra y el color por capacidad si falta el color guardado', () => {
  const html = render({});
  assert.match(html, /FO-11/);
  assert.match(html, /24 hilos/);
  assert.match(html, /110\.3 m/);
  assert.match(html, /aria-label="Verde"[^>]*aria-pressed="true"/);
  assert.match(html, /Abrir inspector de fibra/);
  assert.doesNotMatch(html, /Guardar color/);
});

test('el color guardado prevalece sobre el de capacidad y se reconoce sin importar las mayúsculas', () => {
  const html = render({ color: '#EF4444' });
  assert.match(html, /aria-label="Rojo"[^>]*aria-pressed="true"/);
  assert.doesNotMatch(html, /Vista previa/);
});

test('la vista previa personalizada permite descartar, guardar o guardar y abrir el inspector', () => {
  const html = render({ preview: '#123abc' });
  assert.match(html, /#123ABC/);
  assert.match(html, /Vista previa sin guardar/);
  assert.match(html, /Descartar/);
  assert.match(html, /Guardar color/);
  assert.match(html, /Guardar y abrir inspector/);
});

test('un lector ve el color persistido y el acceso al inspector sin controles de edición', () => {
  const html = render({ color: '#119911', preview: '#123abc', canEdit: false });
  assert.match(html, /#119911/);
  assert.match(html, /Abrir inspector de fibra/);
  assert.doesNotMatch(html, /#123ABC|type="color"|Predeterminado|Guardar|Descartar|aria-pressed/);
});
