import { defineConfig, configDefaults } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Mirror the tsconfig `@/*` -> apps/web root mapping so component tests (which import
// app code that uses the `@/` alias) resolve under Vitest too. This is purely additive:
// existing unit tests use relative imports and are unaffected.
const webRoot = fileURLToPath(new URL('.', import.meta.url));

// Unit tests only — Playwright specs under tests/e2e/ run via `pnpm test:e2e`,
// not Vitest (Playwright's test() throws if collected by Vitest).
export default defineConfig({
  // Use the automatic JSX runtime (same as Next), so component tests can render TSX without
  // importing React explicitly. Matches how the app's own components are authored.
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: {
      '@/': `${webRoot}`,
      // Next resolves `server-only` at build time; under vitest it is an empty module, so a lib a test
      // imports may import it (the feature switch does) without every test stubbing it.
      'server-only': fileURLToPath(
        new URL('./__tests__/helpers/server-only-stub.ts', import.meta.url),
      ),
      // `next/font/google` is filled in by Next's compiler only; under vitest each loader returns a
      // font with no class (the stub names the loaders the app uses).
      'next/font/google': fileURLToPath(
        new URL('./__tests__/helpers/next-font-google-stub.ts', import.meta.url),
      ),
    },
  },
  test: {
    exclude: [...configDefaults.exclude, 'tests/e2e/**'],
    // Pin per-file isolation (the vitest default) EXPLICITLY: several route tests `vi.mock` shared
    // lib modules (`@/lib/report-ownership`, `@/lib/reports`) while their sibling lib tests
    // (report-ownership.test.ts, badge-report.test.ts) exercise the REAL modules to value-pin the
    // ownership/badge security boundary. File isolation is what keeps those module-mocks from leaking
    // across files; a future `isolate: false` speed tweak would silently make the boundary tests flaky.
    isolate: true,
    // In CI, two test processes rather than the default (one per core but one). Several files here
    // hold PGlite databases, which live outside the JS heap, at 1–2 GB a process (measured peak per
    // file); three at once left too little of the runner's memory, and the job was stopped by a
    // runner shutdown. Local runs keep the default.
    ...(process.env.CI ? { poolOptions: { forks: { maxForks: 2, minForks: 1 } } } : {}),
  },
});
