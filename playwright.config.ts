// Playwright E2E tesztek. Alapból lefordítja az appot, és a kész változatot indítja el helyben (vite preview, a helyi D1-gyel).
// (7/b óta: a fejlesztői szerver az első megnyitáskor fordítja az oldalakat, ez a sok dashboard-oldallal lassú és ingadozó lett.)
// Ha már fut egy szerver a 3000-es porton (pl. npm run dev), azt használja.
// Az éles címet így lehet tesztelni: $env:BASE_URL='https://...workers.dev'; npm run test:e2e
import { defineConfig } from '@playwright/test'
import { tvStorage } from './tests/e2e/tv-token'

const baseURL = process.env.BASE_URL ?? 'http://localhost:3000'

export default defineConfig({
  testDir: 'tests/e2e',
  // az éles adatbázist soha ne töltse fel tesztadattal
  globalSetup: process.env.BASE_URL ? undefined : './tests/e2e/global-setup.ts',
  workers: 1,
  timeout: 30_000,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    // helyben a böngésző a párosított teszt TV tokenjével indul (7/b); az élesen nincs ilyen TV
    storageState: process.env.BASE_URL ? undefined : tvStorage(baseURL),
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'npm run build && npx vite preview --port 3000',
        url: baseURL,
        reuseExistingServer: true,
        timeout: 300_000, // fordítás + indulás
      },
})
