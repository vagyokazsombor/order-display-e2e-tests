// Pult fejlesztés 2. szakasz – a pult csak a dashboardról nyitható meg, pultonkénti PIN-nel:
// belépő nélkül dashboard / login; „Megnyitás” → új ablak, a pult saját PIN-je; belépő nélkül az API sem nyit;
// idegen étterem tagja nem kap belépőt (403); a Nap zárása után a munkamenet érvénytelen.
// A helyi "teszt" helyszínen fut (Pult 1: 0000, és egy második „Grill” pult 5555-tel).
import { expect, test, type Page } from '@playwright/test'
import { forgetSession, login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { DEFAULT_SETTINGS, clearPinAttempts, resetPultsDb, resetVenue, venueDb } from './helpers'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.use({ viewport: { width: 1366, height: 900 } })

const row = (page: Page, name: string) =>
  page.getByTestId('pult-card').filter({ has: page.getByRole('heading', { name: name, exact: true }) })

async function enterPin(pult: Page, pin: string) {
  await pult.click('#power')
  await expect(pult.locator('#pin')).toBeVisible()
  for (const d of pin) await pult.click(`#pinK [data-p="${d}"]`)
}

/** „Megnyitás” a pult sorában → a felugró ablak (a pult), betöltve. */
async function openFromDevices(page: Page, name: string) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), row(page, name).getByRole('button', { name: 'Megnyitás' }).click()])
  await expect(popup).toHaveURL(/\/admin\/teszt$/)
  await expect(popup.locator('#splash')).toBeVisible({ timeout: 15_000 })
  expect(await popup.evaluate(() => window.name)).toMatch(/^pixq-pult-/)
  return popup
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  venueDb({ foodButtons: DEFAULT_SETTINGS.foodButtons })
  resetPultsDb()
  clearPinAttempts()
  await api.dispose()
})
test.afterAll(() => resetPultsDb())

test('belépő nélkül az /admin/teszt a dashboardra irányít; kijelentkezve onnan a /login-ra', async ({ page }) => {
  await page.goto('/admin/teszt')
  await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard%2Fteszt$/, { timeout: 15_000 })

  await login(page, USERS.owner)
  await page.goto('/admin/teszt')
  await expect(page).toHaveURL(/\/dashboard\/teszt$/, { timeout: 15_000 })
})

test('belépő nélkül az /api/venues/teszt/open helyes PIN-nel is 401', async ({ request }) => {
  const res = await request.post('/api/venues/teszt/open', { data: { pin: '0000' } })
  expect(res.status()).toBe(401)
  expect((await res.json()).error.reason).toBe('no_entry')
})

test('„Megnyitás” → új ablak, a pult saját PIN-jét kéri; a másik pult PIN-jével nem lép be; két pult egy böngészőben', async ({ page }) => {
  await login(page, USERS.owner)
  await page.goto('/dashboard/teszt/devices')
  await waitHydrated(page)
  // második pult: Grill, 5555, csak a GRILL PULT gomb
  await page.getByRole('button', { name: 'Új pult' }).click()
  const form = page.getByTestId('pult-new')
  await form.getByLabel('A pult neve').fill('Grill')
  await form.getByLabel('Új pult PIN (4 számjegy)').fill('5555')
  await form.getByLabel('Új PIN még egyszer').fill('5555')
  await form.getByLabel('PIZZA', { exact: true }).uncheck()
  await form.getByLabel('NO ICON', { exact: true }).uncheck()
  await form.getByRole('button', { name: 'Létrehozás' }).click()
  await expect(row(page, 'Grill')).toBeVisible()

  const grill = await openFromDevices(page, 'Grill')
  // a Pult 1 PIN-je (0000) a Grill pultot nem nyitja
  await enterPin(grill, '0000')
  await expect(grill.locator('#pinM')).not.toBeEmpty()
  await expect(grill.locator('#admin')).toBeHidden()
  // a saját PIN-je igen, és csak a saját gombja látszik
  for (let i = 0; i < 4; i++) await grill.click('#pinK [data-p="⌫"]')
  for (const d of '5555') await grill.click(`#pinK [data-p="${d}"]`)
  await expect(grill.locator('#admin')).toBeVisible({ timeout: 10_000 })
  await expect(grill.locator('#foods .food')).toHaveCount(1, { timeout: 10_000 })
  await expect(grill.locator('#foods .food')).toContainText('GRILL PULT')

  // a fejléc legördülőjéből a Pult 1 – ugyanabban a böngészőben, külön ablakban
  const [pult1] = await Promise.all([
    page.waitForEvent('popup'),
    (async () => {
      await page.getByTestId('open-pult-menu').click()
      await page.getByRole('menuitem', { name: 'Pult 1' }).click()
    })(),
  ])
  await expect(pult1).toHaveURL(/\/admin\/teszt$/)
  await expect(pult1.locator('#splash')).toBeVisible({ timeout: 15_000 })
  // a Grill PIN-je a Pult 1-et nem nyitja, a sajátja igen
  await enterPin(pult1, '5555')
  await expect(pult1.locator('#pinM')).not.toBeEmpty()
  for (let i = 0; i < 4; i++) await pult1.click('#pinK [data-p="⌫"]')
  for (const d of '0000') await pult1.click(`#pinK [data-p="${d}"]`)
  await expect(pult1.locator('#admin')).toBeVisible({ timeout: 10_000 })
  await expect(pult1.locator('#foods .food')).toHaveCount(3, { timeout: 10_000 })
  // a Grill ablak közben is a Grill pult maradt (ablakonként külön pult)
  await grill.reload()
  await expect(grill.locator('#admin')).toBeVisible({ timeout: 15_000 })
  await expect(grill.locator('#foods .food')).toHaveCount(1, { timeout: 10_000 })
  await grill.close()
  await pult1.close()
})

test('más étterem tagjaként az openPult 403', async ({ page, browser, baseURL }) => {
  await login(page, USERS.owner)
  await page.goto('/dashboard/teszt/devices')
  await waitHydrated(page)
  // a „Megnyitás” kérése (szerverfüggvény) – ezt küldjük el az idegen étterem adminjának munkamenetével
  const [request, popup] = await Promise.all([
    page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('_serverFn')),
    page.waitForEvent('popup'),
    row(page, 'Pult 1').getByRole('button', { name: 'Megnyitás' }).click(),
  ])
  await popup.close()

  const ctx = await browser.newContext({ baseURL })
  const stranger = await ctx.newPage()
  await login(stranger, USERS.stranger)
  const headers = { ...request.headers() }
  delete headers.cookie
  const res = await stranger.request.post(request.url(), { headers, data: request.postData()! })
  expect(res.status()).toBe(403)
  // és belépő sem jött létre: az /admin/teszt nála a dashboardra irányít (ahol nincs joga)
  expect(res.headers()['set-cookie'] ?? '').not.toContain('pixq_p_teszt')
  await ctx.close()
  forgetSession(USERS.stranger)
})

test('a Nap zárása után a pult munkamenet érvénytelen: a pult a dashboardra megy, az API 401', async ({ page }) => {
  await login(page, USERS.owner)
  await page.goto('/dashboard/teszt/devices')
  await waitHydrated(page)
  const pult = await openFromDevices(page, 'Pult 1')
  await enterPin(pult, '0000')
  await expect(pult.locator('#admin')).toBeVisible({ timeout: 10_000 })

  // a pult ablakának kéréseivel (ugyanaz a böngésző, a pult fejlécével): nyitva, írhat
  const pultId = (await pult.evaluate(() => window.name)).replace('pixq-pult-', '')
  const api = pult.context().request
  const h = { 'x-pixq-pult': pultId }
  expect((await (await api.get('/api/venues/teszt/session', { headers: h })).json()).data).toMatchObject({ entry: true, valid: true })
  expect((await api.post('/api/venues/teszt/submit', { headers: h, data: { number: '21', foods: [] } })).ok()).toBe(true)

  // Nap zárása
  expect((await api.post('/api/venues/teszt/close', { headers: h })).ok()).toBe(true)
  // a pult magától a dashboardra megy (a felhasználó be van lépve: az étterem oldalára)
  await expect(pult).toHaveURL(/\/dashboard\/teszt$/, { timeout: 15_000 })
  // a régi belépővel semmi nem megy
  expect((await (await api.get('/api/venues/teszt/session', { headers: h })).json()).data).toEqual({ entry: false, valid: false, pult: null })
  const res = await api.post('/api/venues/teszt/submit', { headers: h, data: { number: '22', foods: [] } })
  expect(res.status()).toBe(401)
  const open = await api.post('/api/venues/teszt/open', { headers: h, data: { pin: '0000' } })
  expect((await open.json()).error.reason).toBe('no_entry')
  await pult.close()
})
