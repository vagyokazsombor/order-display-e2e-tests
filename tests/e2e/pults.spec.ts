// Pult fejlesztés 1. szakasz – pultok az Eszközök oldalon: létrehozás / átnevezés / törlés, a pultlimit (max_pults),
// pultonként kipipált ételgombok (a pult felülete is csak azokat mutatja), és a régi /buttons cím átirányítása.
// A helyi "teszt" helyszínen fut, ami ugyanúgy 2-es limitű, mint egy valódi étterem; az éles adatokat nem érinti.
import { expect, test, type Page } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { DEFAULT_SETTINGS, pultOpen, resetPultsDb, resetVenue, venueDb } from './helpers'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 1366, height: 900 } })

const devices = async (page: Page) => {
  await page.goto('/dashboard/teszt/devices')
  await waitHydrated(page)
  return page.getByTestId('pults')
}
// a pult sora a név cellájának pontos egyezésével (a gombok felirata, pl. GRILL PULT, ne zavarjon be)
// a pult kártyája a nevével (címsor) – a gombok felirata (pl. GRILL PULT) ne zavarjon be
const row = (page: Page, name: string) =>
  page.getByTestId('pult-card').filter({ has: page.getByRole('heading', { name, exact: true }) })
/** A pult „Szerkesztés” űrlapja (név, PIN, látható gombok + alap, Törlés). */
const edit = async (page: Page, name: string) => {
  await row(page, name).getByRole('button', { name: 'Szerkesztés' }).click()
  return page.getByTestId('pult-edit')
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  venueDb({ foodButtons: DEFAULT_SETTINGS.foodButtons })
  resetPultsDb()
  await api.dispose()
})
test.afterAll(() => resetPultsDb())

test('a régi Ételgombok cím (/buttons) az Eszközökre irányít; a menüben nincs Ételgombok', async ({ page }) => {
  await login(page, USERS.owner)
  await page.goto('/dashboard/teszt/buttons')
  await expect(page).toHaveURL(/\/dashboard\/teszt\/devices$/)
  await waitHydrated(page)
  await expect(page.getByTestId('venue-nav').getByRole('link', { name: /Ételgombok/ })).toHaveCount(0)
  // az ételgombok szerkesztése itt van (adminnak); a várakozó feliratok az 5. szakasz óta a Megjelenés oldalon
  await expect(page.getByTestId('food-buttons')).toBeVisible()
  await expect(page.getByTestId('wait-texts')).toHaveCount(0)
})

test('pult létrehozható, átnevezhető, törölhető; 2 pultnál a 3. tiltott; az utolsó pult nem törölhető', async ({ page }) => {
  await login(page, USERS.owner)
  const card = await devices(page)
  await expect(card.getByTestId('pult-card')).toHaveCount(1)
  await expect(card.getByTestId('pult-count')).toHaveText('1/2 pult')
  // az egyetlen pult nem törölhető
  const only = await edit(page, 'Pult 1')
  await expect(only.getByRole('button', { name: 'Törlés' })).toBeDisabled()
  await only.getByRole('button', { name: 'Mégse' }).click()

  // új pult: név, PIN kétszer, csak a GRILL PULT gomb
  await card.getByRole('button', { name: 'Új pult' }).click()
  const form = page.getByTestId('pult-new')
  await form.getByLabel('A pult neve').fill('Grill pult')
  await form.getByLabel('Új pult PIN (4 számjegy)').fill('5555')
  await form.getByLabel('Új PIN még egyszer').fill('5555')
  await form.getByLabel('PIZZA', { exact: true }).uncheck()
  await form.getByLabel('NO ICON', { exact: true }).uncheck()
  await form.getByRole('button', { name: 'Létrehozás' }).click()
  await expect(page.getByText('Grill pult létrehozva')).toBeVisible()
  await expect(card.getByTestId('pult-card')).toHaveCount(2)
  await expect(row(page, 'Grill pult').locator('[data-button]')).toHaveText([/GRILL PULT/])

  // limit: 2/2 → az „Új pult” tiltott, magyarázattal
  await expect(card.getByTestId('pult-count')).toHaveText('2/2 pult')
  await expect(card.getByRole('button', { name: 'Új pult' })).toBeDisabled()
  await expect(card.getByTestId('pult-limit')).toContainText('Elérted a pultok maximális számát (2/2)')

  // átnevezés (a Szerkesztés űrlapon; a PIN üresen hagyva nem változik)
  const renaming = await edit(page, 'Grill pult')
  await renaming.getByLabel('A pult neve').fill('Grill')
  await renaming.getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('Pult mentve').first()).toBeVisible()
  await expect(row(page, 'Grill')).toHaveCount(1)
  await expect(row(page, 'Grill pult')).toHaveCount(0)

  // törlés (megerősítéssel) → újra hozható létre pult
  page.once('dialog', (d) => void d.accept())
  await (await edit(page, 'Grill')).getByRole('button', { name: 'Törlés' }).click()
  await expect(page.getByText('Grill törölve')).toBeVisible()
  await expect(card.getByTestId('pult-card')).toHaveCount(1)
  await expect(card.getByRole('button', { name: 'Új pult' })).toBeEnabled()
})

test('a pultonként kipipált ételgombok mentődnek, és a pult felülete csak azokat mutatja', async ({ page, browser, baseURL }) => {
  await login(page, USERS.owner)
  await devices(page)
  const form = await edit(page, 'Pult 1')
  await form.getByLabel('GRILL PULT', { exact: true }).uncheck()
  await form.getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('Pult mentve').first()).toBeVisible()
  await expect(row(page, 'Pult 1').locator('[data-button]')).toHaveText([/PIZZA/, /NO ICON/])

  // újratöltés után is így van (az adatbázisban)
  await page.reload()
  await waitHydrated(page)
  await expect(row(page, 'Pult 1').locator('[data-button]')).toHaveText([/PIZZA/, /NO ICON/])

  // üres lista nem menthető
  const empty = await edit(page, 'Pult 1')
  await empty.getByLabel('PIZZA', { exact: true }).uncheck()
  await empty.getByLabel('NO ICON', { exact: true }).uncheck()
  await page.getByTestId('pult-edit').getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('Legalább egy ételgombot pipálj ki.')).toBeVisible()
  await page.getByTestId('pult-edit').getByRole('button', { name: 'Mégse' }).click()

  // a pult (PIN-nel belépve) csak a kipipált gombokat mutatja; a GRILL PULT billentyűje (G) sem működik
  const ctx = await browser.newContext({ baseURL })
  expect((await pultOpen(ctx.request)).ok()).toBe(true)
  const pult = await ctx.newPage()
  await pult.goto('/admin/teszt')
  await expect(pult.locator('#foods .food')).toHaveCount(2, { timeout: 10_000 })
  await expect(pult.locator('#foods .food').first()).toContainText('PIZZA')
  await expect(pult.locator('#foods .food').filter({ hasText: 'GRILL PULT' })).toHaveCount(0)
  await pult.locator('body').click({ position: { x: 5, y: 5 } })
  await pult.keyboard.press('g')
  await expect(pult.locator('#foods .food[aria-pressed="true"]')).toHaveCount(0)
  await ctx.request.post('/api/venues/teszt/close')
  await ctx.close()

  resetPultsDb()
})

test('a munkatárs (staff) a pultok listáját látja, szerkesztés nélkül – csak megnyitni tudja őket', async ({ page }) => {
  await login(page, USERS.staff)
  const card = await devices(page)
  await expect(card.getByTestId('pult-card')).toHaveCount(1)
  await expect(card.getByRole('button')).toHaveText(['Megnyitás'])
  await expect(page.getByTestId('food-buttons')).toHaveCount(0)
  await expect(page.getByTestId('wait-texts')).toHaveCount(0)
})

test('max_pults: csak a superadmin módosíthatja a /dashboard/admin oldalon; más 403', async ({ page, browser, baseURL }) => {
  await login(page, USERS.admin)
  await page.goto('/dashboard/admin')
  await waitHydrated(page)
  const field = page.getByLabel('TESZT: pultok maximális száma', { exact: true })
  await expect(field).toHaveValue('2')
  await field.fill('3')
  // a mentés kérése: ezt küldjük el később egy nem superadmin munkamenettel
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('_serverFn')),
    page.getByTestId('venue-table').getByRole('button', { name: 'Mentés' }).click(),
  ])
  await expect(page.getByText('TESZT: pultlimit mentve')).toBeVisible()

  // az étterem adminja most 3 pultot hozhat létre
  const ownerCtx = await browser.newContext({ baseURL })
  const owner = await ownerCtx.newPage()
  await login(owner, USERS.owner)
  await expect((await devices(owner)).getByTestId('pult-count')).toHaveText('1/3 pult')

  // ugyanaz a kérés az étterem adminjának munkamenetével: 403, és a limit nem változik
  const headers = { ...request.headers() }
  delete headers.cookie
  const replay = await owner.request.post(request.url(), { headers, data: request.postData()! })
  expect(replay.status()).toBe(403)
  await owner.reload()
  await waitHydrated(owner)
  await expect(owner.getByTestId('pult-count')).toHaveText('1/3 pult')
  await ownerCtx.close()

  // vissza 2-re
  await field.fill('2')
  await page.getByTestId('venue-table').getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('TESZT: pultlimit mentve').first()).toBeVisible()
})
