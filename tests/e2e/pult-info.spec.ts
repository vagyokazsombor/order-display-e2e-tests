// Pult fejlesztés 4. szakasz – az Info panel teteje (pult, megnyitó, szerepkör, mai számláló) és az óra a fejlécben.
// A helyi "teszt" helyszínen fut; a pultot munkatárs „Pultos Pál” nyitja meg (a belépő a helyi adatbázisba kerül).
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { pultEntry, pultOpen, resetPultsDb, resetVenue } from './helpers'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 60_000 })
test.use({ viewport: { width: 1366, height: 768 } })

const base = '/api/venues/teszt'

/** Egy böngésző-kontextus, amelyben a „Pult 1”-et Pultos Pál (munkatárs) nyitotta meg és a PIN-t is beírta. */
async function staffPult(context: BrowserContext) {
  const entry = pultEntry('teszt', { role: 'staff', userId: 'e2e-pal', userName: 'Pultos Pál' })
  const res = await context.request.post(`${base}/open`, { headers: { cookie: entry.cookie }, data: { pin: '0000' } })
  expect(res.ok()).toBe(true)
}
async function openInfo(page: Page) {
  await page.click('#infoBtn2')
  await expect(page.locator('#info')).toBeVisible()
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  resetPultsDb()
  // tiszta számláló: a Nap zárása az admin által megnyitott pultról
  expect((await pultOpen(api)).ok()).toBe(true)
  expect((await api.post(`${base}/close`)).ok()).toBe(true)
  await api.dispose()
})

test('Info panel: a pult neve, ki nyitotta meg és milyen szerepkörrel; munkatársnál nincs Nap zárása; nincs útmutató és FUN', async ({ page }) => {
  await staffPult(page.context())
  await page.goto('/admin/teszt')
  await expect(page.locator('#admin')).toBeVisible({ timeout: 15_000 })
  await openInfo(page)
  await expect(page.locator('#iWho')).toHaveText('Pult 1 · megnyitotta: Pultos Pál (Munkatárs)')
  await expect(page.locator('#closeDay')).toBeHidden()
  await expect(page.locator('#iSteps, #fun, #fxList')).toHaveCount(0)
  // a kapcsolat rész marad
  await expect(page.locator('#iContactL')).toContainText('LinkedIn')
  // angolul is
  await page.click('#infoX')
  await page.locator('#admin .lang [data-l="en"]').click()
  await openInfo(page)
  await expect(page.locator('#iWho')).toHaveText('Pult 1 · opened by: Pultos Pál (Staff)')
  await page.click('#infoX')
  await page.locator('#admin .lang [data-l="hu"]').click()
})

test('számláló: két kiírás után 2-vel nő; a Nap zárása után 0', async ({ page, playwright, baseURL }) => {
  await staffPult(page.context())
  await page.goto('/admin/teszt')
  await expect(page.locator('#admin')).toBeVisible({ timeout: 15_000 })
  await openInfo(page)
  const count = async () => Number(await page.locator('#iCountN').innerText())
  await expect(page.locator('#iCountL')).toHaveText('Ma kiadott rendelések ezen a pulton:')
  await expect(page.locator('#iCountN')).toHaveText(/^\d+$/)
  // a szám jól olvasható: nagy pixeles betű, a téma szövegszínével (nem a halvány másodlagos színnel)
  expect(await page.locator('#iCountN').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(20)
  const before = await count()

  // két kiírás ebből a pultból (a felületről), és egy átadás – az nem új kiírás
  await page.click('#infoX')
  for (const n of ['71', '72']) {
    for (const d of n) await page.click(`#keys [data-k="${d}"]`)
    await page.click('#send')
    await expect(page.locator('#orders').getByRole('img', { name: n, exact: true })).toBeVisible()
  }
  for (const d of '71') await page.click(`#keys [data-k="${d}"]`)
  await page.click('#send')
  await expect(page.locator('#orders').getByRole('img', { name: '71', exact: true })).toHaveCount(0)
  await openInfo(page)
  await expect(page.locator('#iCountN')).toHaveText(String(before + 2))

  // Nap zárása (admin), majd újra megnyitva: 0
  const admin = await playwright.request.newContext({ baseURL })
  expect((await pultOpen(admin)).ok()).toBe(true)
  expect((await admin.post(`${base}/close`)).ok()).toBe(true)
  await admin.dispose()
  await staffPult(page.context())
  const info = await (await page.context().request.get(`${base}/pult-info`)).json()
  expect(info.data).toMatchObject({ pult: { name: 'Pult 1' }, openedBy: { name: 'Pultos Pál', role: 'staff' }, today: 0 })
})

test('a pult-info végpont csak a saját, PIN után megnyitott pult munkamenetének válaszol', async ({ playwright, baseURL }) => {
  const anon = await playwright.request.newContext({ baseURL })
  expect((await anon.get(`${base}/pult-info`)).status()).toBe(401)
  // belépő van, de PIN még nincs
  const entry = pultEntry('teszt')
  expect((await anon.get(`${base}/pult-info`, { headers: { cookie: entry.cookie } })).status()).toBe(401)
  await anon.dispose()
})

test('óra a fejlécben: ÓÓ:PP, Europe/Budapest, a perc váltásakor frissül', async ({ page }) => {
  // a Playwright órája az install után a valódi idővel halad: a betöltés után megállítjuk egy pontos időpontban
  // 2026-12-02 09:05:30 UTC = 10:05:30 Budapesten (télen UTC+1)
  await page.clock.install({ time: new Date('2026-12-02T09:05:00Z') })
  await staffPult(page.context())
  await page.goto('/admin/teszt')
  await expect(page.locator('#clock')).toHaveText('10:05', { timeout: 15_000 })
  await page.clock.pauseAt(new Date('2026-12-02T09:05:30Z'))
  await expect(page.locator('#clock')).toHaveText('10:05')
  // fél perc múlva vált (a perc váltásához igazítva, nem a betöltéstől számolt 60 mp-enként)
  await page.clock.runFor(29_000)
  await expect(page.locator('#clock')).toHaveText('10:05')
  await page.clock.runFor(2_000)
  await expect(page.locator('#clock')).toHaveText('10:06')
})

test('óra: nyári időszámítás (UTC+2) és 24 órás formátum éjfél után', async ({ page }) => {
  // 2026-07-01 22:59:30 UTC = 00:59:30 Budapesten (nyáron UTC+2)
  await page.clock.install({ time: new Date('2026-07-01T22:59:00Z') })
  await staffPult(page.context())
  await page.goto('/admin/teszt')
  await expect(page.locator('#clock')).toHaveText('00:59', { timeout: 15_000 })
  await page.clock.pauseAt(new Date('2026-07-01T22:59:30Z'))
  await page.clock.runFor(31_000)
  await expect(page.locator('#clock')).toHaveText('01:00')
})

test('a pulton teljes képernyő gomb van (be / ki), „TV nézet” gomb nincs', async ({ page }) => {
  await staffPult(page.context())
  await page.goto('/admin/teszt')
  await expect(page.locator('#admin')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('#toTv')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /TV nézet/ })).toHaveCount(0)
  const fs = page.locator('#fsBtn')
  await expect(fs).toHaveText('⛶ Teljes képernyő')
  await fs.click()
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true)
  await expect(fs).toHaveText('⛶ Kilépés')
  await fs.click()
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false)
  await expect(fs).toHaveText('⛶ Teljes képernyő')
})
