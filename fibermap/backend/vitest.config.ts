import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`.
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    // Evita ejecutar copias temporales o artefactos; las pruebas e2e usan su propia configuración.
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
  },
});
