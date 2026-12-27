// Alapértelmezett étel pultonként: az Eszközök → Pultok kártya Szerkesztés űrlapján, a látható gombok mellett („Alap”).
// A pulton minden új számnál ez van előre kijelölve, Enter / GYERÜNK ezzel küld, de át lehet váltani, a kijelölést
// levéve NO ICON megy ki, az Esc visszaállítja. Két pultnak eltérő alapja lehet; ahol nincs, nincs előkijelölés.
// A helyi "teszt" helyszínen (Pult 1: 0000; „Csak pizza”: 4444).
import { expect, test, type Page } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { DEFAULT_SETTINGS, addPultDb, pultOpen, resetPultsDb, resetVenue, venueDb } from './helpers'
import { TV_HEADERS } from './tv-token'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.use({ viewport: { width: 1366, height: 900 } })

const pressed = (pult: Page) => pult.locator('#foods .food[aria-pressed="true"] span')
const tvFoods = async (pult: Page, number: string) => {
  const res = await pult.context().request.get('/api/venues/teszt/snapshot', { headers: TV_HEADERS })
  return ((await res.json()).data.orders as Array<{ number: string; foods: string[] }>).find((o) => o.number === number)?.foods
}
const card = (page: Page, name: string) =>
  page.getByTestId('pult-card').filter({ has: page.getByRole('heading', { name, exact: true }) })

async function openPultPage(browser: import('@playwright/test').Browser, baseURL: string, pin: string, pult?: string) {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1366, height: 768 } })
  expect((await pultOpen(ctx.request, pin, 'teszt', pult)).ok()).toBe(true)
  const page = await ctx.newPage()
  await page.goto('/admin/teszt')
  await expect(page.locator('#admin')).toBeVisible({ timeout: 15_000 })
  return page
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  await api.dispose()
  venueDb({ foodButtons: DEFAULT_SETTINGS.foodButtons, multiFood: false })
  resetPultsDb()
  await addPultDb('Csak pizza', '4444', ['pizza', 'none'])
})
test.afterAll(() => resetPultsDb())

test('az Ételgombok szerkesztőben nincs már „Alap”; a pultonkénti alapot a Pultok kártyán lehet beállítani', async ({ page }) => {
  await login(page, USERS.owner)
  await page.goto('/dashboard/teszt/devices')
  await waitHydrated(page)
  await expect(page.getByTestId('food-buttons').getByText('Alap', { exact: true })).toHaveCount(0)

  // Pult 1: GRILL PULT
  await card(page, 'Pult 1').getByRole('button', { name: 'Szerkesztés' }).click()
  const form = page.getByTestId('pult-edit')
  await expect(form.getByLabel('Nincs alapértelmezett étel')).toBeChecked()
  await expect(form.getByLabel('NO ICON az alapértelmezett étel')).toBeDisabled()
  await form.getByLabel('GRILL PULT az alapértelmezett étel').check()
  await form.getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('Pult mentve').first()).toBeVisible()
  await expect(card(page, 'Pult 1').locator('[data-default]')).toContainText('GRILL PULT')

  // a nem látható gomb nem lehet alap: a „Csak pizza” pulton a GRILL PULT rádió tiltva
  await card(page, 'Csak pizza').getByRole('button', { name: 'Szerkesztés' }).click()
  const other = page.getByTestId('pult-edit')
  await expect(other.getByLabel('GRILL PULT az alapértelmezett étel')).toBeDisabled()
  await other.getByRole('button', { name: 'Mégse' }).click()

  // újratöltés után is megvan
  await page.reload()
  await waitHydrated(page)
  await expect(card(page, 'Pult 1').locator('[data-default]')).toContainText('GRILL PULT')
  await expect(card(page, 'Csak pizza').locator('[data-default]')).toHaveCount(0)
})

test('a pulton minden új számnál előre kijelölve; Enter ezzel küld; átváltható; levéve NO ICON; Esc visszaállítja', async ({ browser, baseURL }) => {
  const pult = await openPultPage(browser, baseURL!, '0000')
  await expect(pressed(pult)).toHaveText([/^GRILL PULT/], { timeout: 10_000 })

  // 1) csak szám + Enter → GRILL PULT
  await pult.locator('body').click({ position: { x: 5, y: 5 } })
  await pult.keyboard.type('81')
  await pult.keyboard.press('Enter')
  await expect.poll(() => tvFoods(pult, '81')).toEqual(['burger'])
  await expect(pressed(pult)).toHaveText([/^GRILL PULT/])

  // 2) átváltás PIZZA-ra, GYERÜNK → PIZZA
  for (const d of '82') await pult.click(`#keys [data-k="${d}"]`)
  await pult.click('#foods [data-f="pizza"]')
  await pult.click('#send')
  await expect.poll(() => tvFoods(pult, '82')).toEqual(['pizza'])
  await expect(pressed(pult)).toHaveText([/^GRILL PULT/])

  // 3) a kijelölést levéve → NO ICON
  for (const d of '83') await pult.click(`#keys [data-k="${d}"]`)
  await pult.click('#foods [data-f="burger"]')
  await expect(pressed(pult)).toHaveCount(0)
  await pult.click('#send')
  await expect.poll(() => tvFoods(pult, '83')).toEqual([])

  // Esc: visszaáll az alapértelmezett
  for (const d of '84') await pult.click(`#keys [data-k="${d}"]`)
  await pult.click('#foods [data-f="pizza"]')
  await pult.keyboard.press('Escape')
  await expect(pressed(pult)).toHaveText([/^GRILL PULT/])
  await pult.context().close()
})

test('pultonként eltérő alap: a „Csak pizza” pult alap nélkül indul, PIZZA-ra állítva azt jelöli ki', async ({ page, browser, baseURL }) => {
  const pizza = await openPultPage(browser, baseURL!, '4444', 'Csak pizza')
  await expect(pizza.locator('#foods .food')).toHaveCount(2, { timeout: 10_000 })
  await expect(pressed(pizza)).toHaveCount(0)

  await login(page, USERS.owner)
  await page.goto('/dashboard/teszt/devices')
  await waitHydrated(page)
  await card(page, 'Csak pizza').getByRole('button', { name: 'Szerkesztés' }).click()
  await page.getByTestId('pult-edit').getByLabel('PIZZA az alapértelmezett étel').check()
  await page.getByTestId('pult-edit').getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('Pult mentve').first()).toBeVisible()

  // a nyitott pult a következő lekérésnél átveszi (szám nélkül azonnal előre kijelöli)
  await expect(pressed(pizza)).toHaveText([/^PIZZA/], { timeout: 10_000 })
  await pizza.context().close()
})
