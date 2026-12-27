// Pult fejlesztés 6. szakasz – a „powered by” felirat: ikon nélkül, folyamatosan látható, a szövegét csak a superadmin
// módosíthatja (más 403), az új szöveg a pulton és a TV-n is látszik, és a kereten belül marad 1366×768-tól 1920×1080-ig.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { pultOpen, resetVenue, venueDb } from './helpers'
import { tvStorage } from './tv-token'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 90_000 })

const DEFAULT = 'powered by: vagyokazsombor'
const SIZES = [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
] as const

async function openPult(browser: Browser, baseURL: string, viewport: { width: number; height: number }) {
  const ctx = await browser.newContext({ baseURL, viewport })
  expect((await pultOpen(ctx.request)).ok()).toBe(true)
  const page = await ctx.newPage()
  await page.goto('/admin/teszt')
  await expect(page.locator('#admin')).toBeVisible({ timeout: 15_000 })
  return page
}
async function openTv(browser: Browser, baseURL: string, viewport: { width: number; height: number }) {
  const ctx = await browser.newContext({ baseURL, viewport, storageState: tvStorage(baseURL) })
  const page = await ctx.newPage()
  await page.goto('/display/teszt')
  await expect(page.locator('.tvh h2')).toBeVisible({ timeout: 15_000 })
  return page
}
/** A felirat szövege – ha egy szó, akkor az látszik; a szöveg a textContent-ben van (HTML-ként nem értelmezett). */
const pwText = (page: Page) => page.locator('#pw')

async function saveWatermark(page: Page, text: string) {
  const field = page.getByLabel('A felirat szövege')
  await field.fill(text)
  await page.getByTestId('watermark').getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('Felirat mentve').first()).toBeVisible()
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  await api.dispose()
})

test('ikon nélkül, csak a szöveg – a pulton és a TV-n is, folyamatosan látható', async ({ browser, baseURL }) => {
  for (const page of [await openPult(browser, baseURL!, SIZES[0]), await openTv(browser, baseURL!, SIZES[1])]) {
    const pw = pwText(page)
    await expect(pw).toHaveText(DEFAULT)
    await expect(pw.locator('svg, img')).toHaveCount(0)
    await expect(page.locator('#rcSmall')).toHaveCount(0)
    // nem csak a glitch idejére: a felirat alapból is jól látszik
    expect(Number(await pw.evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0.5)
    await expect(pw).toBeVisible()
    await page.context().close()
  }
})

test('a felirat szövegét csak a superadmin módosíthatja (más 403); az új szöveg a pulton és a TV-n is látszik', async ({
  page,
  browser,
  baseURL,
}) => {
  await login(page, USERS.admin)
  await page.goto('/dashboard/admin')
  await waitHydrated(page)
  // a mentés kérése (szerverfüggvény) – ezt küldjük el később az étterem adminjának munkamenetével
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('_serverFn')),
    saveWatermark(page, 'készítette: <b>teszt</b>'),
  ])

  // a pult és a TV az új szöveget mutatja – sima szövegként (a <b> nem lesz félkövér)
  const pult = await openPult(browser, baseURL!, SIZES[0])
  await expect(pwText(pult)).toHaveText('készítette: <b>teszt</b>')
  await expect(pult.locator('#pw b')).toHaveCount(0)
  const tv = await openTv(browser, baseURL!, SIZES[1])
  await expect(pwText(tv)).toHaveText('készítette: <b>teszt</b>', { timeout: 20_000 })

  // az étterem adminja ugyanezzel a kéréssel: 403, és a szöveg nem változik
  const ctx = await browser.newContext({ baseURL })
  const owner = await ctx.newPage()
  await login(owner, USERS.owner)
  const headers = { ...request.headers() }
  delete headers.cookie
  const res = await owner.request.post(request.url(), { headers, data: request.postData()! })
  expect(res.status()).toBe(403)
  // a dashboard admin oldala nála nem is töltődik be
  await owner.goto('/dashboard/admin')
  await expect(owner.getByTestId('watermark')).toHaveCount(0)
  await ctx.close()
  await expect(pwText(pult)).toHaveText('készítette: <b>teszt</b>')

  // vissza az alapra (a TV referenciaképei ezt mutatják)
  await saveWatermark(page, DEFAULT)
  await pult.context().close()
  await tv.context().close()
})

for (const size of SIZES) {
  for (const theme of ['minimal', 'elenk', 'lila'] as const) {
    test(`a kereten belül marad: ${size.width}×${size.height}, ${theme}`, async ({ browser, baseURL }) => {
      venueDb({ adminTheme: theme })
      // pult: a „Most a TV-n” panel (a jobb alsó keret) belső oldalán belül, margóval
      const pult = await openPult(browser, baseURL!, size)
      await expect(pult.locator('html')).toHaveAttribute('data-pixq-theme', theme, { timeout: 10_000 })
      const [pw, panel] = await Promise.all([pult.locator('#pw').boundingBox(), pult.locator('.panel.list').boundingBox()])
      const bw = await pult.locator('.panel.list').evaluate((el) => parseFloat(getComputedStyle(el).borderRightWidth))
      expect(pw!.x).toBeGreaterThan(panel!.x + bw)
      expect(pw!.x + pw!.width).toBeLessThanOrEqual(panel!.x + panel!.width - bw - 4)
      expect(pw!.y).toBeGreaterThan(panel!.y + bw)
      expect(pw!.y + pw!.height).toBeLessThanOrEqual(panel!.y + panel!.height - bw - 4)
      await pult.context().close()

      // TV: a képernyőn belül, a széltől margóval
      const tv = await openTv(browser, baseURL!, size)
      // a TV a lila (eredeti) témánál nem teszi ki az attribútumot
      await expect
        .poll(() => tv.evaluate(() => document.documentElement.dataset.pixqTheme || 'lila'), { timeout: 20_000 })
        .toBe(theme)
      const box = (await tv.locator('#pw').boundingBox())!
      expect(box.x).toBeGreaterThan(0)
      expect(box.x + box.width).toBeLessThanOrEqual(size.width - 8)
      expect(box.y + box.height).toBeLessThanOrEqual(size.height - 8)
      await tv.context().close()
    })
  }
}

test.afterAll(() => venueDb({ adminTheme: 'minimal' }))
