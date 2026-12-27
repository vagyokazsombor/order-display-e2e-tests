// Dashboard: Better Auth belépés, szerepkörök, bal menü és étteremváltó (7/b), statisztika, napló, eszközök (TV-k, pultok, ételgombok), beállítások, pult PIN csere, Tailwind elszigetelés.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { forgetSession, login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { DEFAULT_SETTINGS, e2eEmail, grantEntry, pultOpen, resetVenue, venueDb } from './helpers'
import { TV_HEADERS } from './tv-token'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 1366, height: 900 } })

const kpi = async (page: Page, id: string) => Number(await page.getByTestId(`${id}-value`).innerText())
/** Pult munkamenet a "teszt" helyszínhez (külön sütitárral) */
async function pult(playwright: typeof import('@playwright/test').request, baseURL: string | undefined, pin = '0000') {
  const api = await playwright.newContext({ baseURL })
  expect((await pultOpen(api, pin)).ok()).toBe(true)
  return api
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  await api.dispose()
})

test('belépés nélkül a /dashboard a /login oldalra visz', async ({ page }) => {
  await page.goto('/dashboard/teszt')
  await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard%2Fteszt$/)
  await expect(page.getByText('PIXQ dashboard')).toBeVisible()
})

test('hibás jelszó: hibaüzenet, nem enged be', async ({ page }) => {
  await login(page, USERS.owner, 'rossz-jelszo-1234')
  await expect(page.getByRole('alert')).toHaveText('Hibás e-mail cím vagy jelszó.')
  await expect(page).toHaveURL(/\/login$/)
})

/** Egy étterem-oldal megnyitása (7/b: külön oldalak a bal menüből), és megvárja, hogy interaktív legyen. */
async function go(page: Page, section: '' | 'orders' | 'devices' | 'appearance' | 'buttons' | 'settings' | 'billing', slug = 'teszt') {
  await page.goto(`/dashboard/${slug}${section ? `/${section}` : ''}`)
  await waitHydrated(page)
}
const nav = (page: Page) => page.getByTestId('venue-nav')

test('az admin belép, és az étterme Áttekintésére kerül: fejléc, KPI-k, csúcsidő, TV-k, teljes menü', async ({ page }) => {
  await login(page, USERS.owner)
  await expect(page).toHaveURL(/\/dashboard\/teszt$/)
  await expect(page.getByTestId('venue-name')).toHaveText('TESZT')
  await expect(page.getByTestId('user-email')).toHaveText(USERS.owner)
  await expect(page.getByTestId('venue-role')).toHaveText('Admin')
  await expect(page.getByTestId('tv-online')).toContainText(/\d+\/1 TV online/) // az előre párosított teszt TV
  for (const id of ['kpi-today', 'kpi-active', 'kpi-wait', 'kpi-peak', 'hourly-chart', 'devices']) await expect(page.getByTestId(id)).toBeVisible()
  await expect(nav(page).getByRole('link')).toHaveText([
    'Áttekintés',
    'Rendelésnapló',
    'Eszközök',
    'Megjelenés és témák',
    'Beállítások',
    'Munkatársak',
    'Előfizetés és számlák',
  ])
  await expect(nav(page).getByRole('link', { name: 'Áttekintés' })).toHaveAttribute('aria-current', 'page')
  // a fejlécben a TV és a pult gomb
  await expect(page.getByRole('link', { name: /TV megnyitása/ })).toHaveAttribute('href', '/display/teszt')
  // a pult csak a dashboardról nyitható meg (2. szakasz): legördülő a pultokkal
  await page.getByTestId('open-pult-menu').click()
  await expect(page.getByRole('menuitem')).toHaveText(['Pult 1'])
  await page.keyboard.press('Escape')
})

test('a statisztika a pult valódi forgalmát mutatja; a napló a Rendelésnapló oldalon szűrhető', async ({ page, playwright, baseURL }) => {
  await login(page, USERS.owner)
  await go(page, '')
  const before = { today: await kpi(page, 'kpi-today') }

  const api = await pult(playwright.request, baseURL)
  await api.post('/api/venues/teszt/clear')
  for (const n of ['701', '702', '703']) await api.post('/api/venues/teszt/submit', { data: { number: n, foods: ['pizza'] } })
  await api.post('/api/venues/teszt/submit', { data: { number: '701', foods: [] } }) // átadás
  await api.dispose()

  await page.reload()
  await expect(page.getByTestId('kpi-today-value')).toHaveText(String(before.today + 3))
  await expect(page.getByTestId('kpi-active-value')).toHaveText('2')
  await expect(page.getByTestId('kpi-wait-value')).not.toHaveText('–')

  // napló a menüből: sorszámra szűrve
  await nav(page).getByRole('link', { name: 'Rendelésnapló' }).click()
  await expect(page).toHaveURL(/\/dashboard\/teszt\/orders$/)
  for (const id of ['daily-chart', 'statuses']) await expect(page.getByTestId(id)).toBeVisible()
  const log = page.getByTestId('order-log')
  // előbb betöltődik a napló (a mai összes rendelés), utána szűrünk
  await expect(log.locator('tbody tr').first()).toBeVisible()
  await log.getByLabel('Sorszám keresése').fill('701')
  await expect(log.locator('tbody tr')).toHaveCount(1)
  await expect(log.locator('tbody tr').first()).toContainText('Átadva')
  await expect(log.locator('tbody tr').first()).toContainText('PIZZA') // a gomb neve
})

test('beállítás: a név a TV-n és a pulton is megjelenik, a város az étteremváltóban', async ({ page, request }) => {
  await login(page, USERS.owner)
  await go(page, 'settings')
  const settings = page.getByTestId('settings')
  await settings.getByLabel('Helyszín neve').fill('TESZT ÚJ NÉV')
  await settings.getByLabel('Város').fill('Szeged')
  await settings.getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByText('Beállítások mentve')).toBeVisible()
  await expect(page.getByTestId('venue-name')).toHaveText('TESZT ÚJ NÉV')
  await expect(page.getByTestId('venue-switcher')).toContainText('Szeged')
  const snap = await (await request.get('/api/venues/teszt/snapshot', { headers: TV_HEADERS })).json()
  expect(snap.data.venue.name).toBe('TESZT ÚJ NÉV')

  await settings.getByLabel('Helyszín neve').fill('TESZT')
  await settings.getByLabel('Város').fill('')
  await settings.getByRole('button', { name: 'Mentés' }).click()
  await expect(page.getByTestId('venue-name')).toHaveText('TESZT')
  await expect(page.getByTestId('venue-switcher')).not.toContainText('Szeged')
})

test('színtéma: a dashboardon átállítva a nyitott (belépett) pult magától átvált', async ({ page, browser, baseURL }) => {
  const pultCtx = await browser.newContext({ baseURL })
  // 7/b: a pult csak PIN után kap adatot – ugyanabban a böngészőben belépünk
  expect((await pultOpen(pultCtx.request)).ok()).toBe(true)
  const pultPage = await pultCtx.newPage()
  await pultPage.goto('/admin/teszt')
  await expect(pultPage.locator('html')).toHaveAttribute('data-pixq-theme', 'minimal')

  await login(page, USERS.owner)
  await go(page, 'appearance')
  const appearance = page.getByTestId('appearance')
  await expect(appearance.getByRole('radio', { name: /Minimál/ })).toHaveAttribute('aria-checked', 'true')
  await appearance.getByRole('radio', { name: /Lila/ }).click()
  await expect(page.getByText('Színtéma mentve')).toBeVisible()
  await expect(appearance.getByRole('radio', { name: /Lila/ })).toHaveAttribute('aria-checked', 'true')

  await expect(pultPage.locator('html')).toHaveAttribute('data-pixq-theme', 'lila', { timeout: 6_000 })
  // újratöltés után is a lila marad (a szerverről és a gyorsítótárból is)
  await pultPage.reload()
  await expect(pultPage.locator('html')).toHaveAttribute('data-pixq-theme', 'lila')

  await appearance.getByRole('radio', { name: /Minimál/ }).click()
  await expect(pultPage.locator('html')).toHaveAttribute('data-pixq-theme', 'minimal', { timeout: 6_000 })
  await pultCtx.close()
})

test('Eszközök: párosítás, TV-lista és a TV / pult link helyes címmel', async ({ page, baseURL }) => {
  await login(page, USERS.owner)
  await go(page, 'devices')
  for (const id of ['pair', 'devices', 'links']) await expect(page.getByTestId(id)).toBeVisible()
  await expect(page.getByTestId('device-row').filter({ hasText: 'Teszt TV' })).toBeVisible()
  const links = page.getByTestId('links')
  await expect(links.getByLabel('TV link', { exact: true })).toHaveValue(`${baseURL}/display/teszt`)
  await expect(links.getByLabel('Pult link', { exact: true })).toHaveValue(`${baseURL}/admin/teszt`)
  // hibás kód: érthető üzenet
  await page.getByLabel('Kód a TV-ről').fill('000000')
  await page.getByLabel('A TV neve').fill('Próba')
  await page.getByRole('button', { name: 'Párosítás' }).click()
  await expect(page.getByText('Nincs ilyen kód, vagy lejárt')).toBeVisible()
})

test('Előfizetés és számlák: helyőrző a díjfizetés módjával', async ({ page }) => {
  await login(page, USERS.owner)
  await go(page, 'billing')
  await expect(page.getByTestId('billing')).toContainText('hamarosan')
  await expect(page.getByTestId('billing-mode')).toHaveText('Előfizetés, havi')
})

test('PIN csere (Eszközök → Pultok): a régi pult munkamenet érvénytelen lesz, az új PIN működik', async ({ page, playwright, baseURL }) => {
  const oldPult = await pult(playwright.request, baseURL, '0000')
  expect((await oldPult.post('/api/venues/teszt/submit', { data: { number: '88', foods: [] } })).ok()).toBe(true)

  await login(page, USERS.owner)
  // a Beállítások oldalon már nincs PIN csere, csak egy utalás az Eszközökre
  await go(page, 'settings')
  await expect(page.getByTestId('pin-moved')).toBeVisible()
  await expect(page.getByTestId('settings').getByRole('button', { name: 'PIN csere' })).toHaveCount(0)

  await go(page, 'devices')
  const changePultPin = async (pin: string) => {
    const row = page.getByTestId('pult-card').filter({ has: page.getByRole('heading', { name: 'Pult 1', exact: true }) })
    await row.getByRole('button', { name: 'Szerkesztés' }).click()
    const form = page.getByTestId('pult-edit')
    await form.getByLabel('Új pult PIN (4 számjegy)').fill(pin)
    await form.getByLabel('Új PIN még egyszer').fill(pin)
    await form.getByRole('button', { name: 'Mentés' }).click()
    await expect(page.getByText('PIN megváltoztatva').first()).toBeVisible()
  }
  await changePultPin('4321')

  const res = await oldPult.post('/api/venues/teszt/clear')
  expect(res.status()).toBe(401)
  expect((await res.json()).error.reason).toBe('no_session')
  await oldPult.dispose()
  const newPult = await pult(playwright.request, baseURL, '4321')
  await newPult.dispose()

  // vissza 0000-ra, hogy a többi teszt működjön
  await changePultPin('0000')
})

test('másik étterem adminja nem látja a "teszt" éttermet, és a nem létezőtől sem tudja megkülönböztetni', async ({ page }) => {
  await login(page, USERS.stranger)
  await expect(page).toHaveURL(/\/dashboard\/teszt-masik$/)
  await expect(page.getByTestId('venue-name')).toHaveText('MASIK TESZT')
  await expect(page.getByTestId('venue-role')).toHaveText('Admin')
  // az étteremváltóban csak a sajátja
  await page.getByTestId('venue-switcher').click()
  await expect(page.getByTestId('switcher-menu').getByRole('menuitem')).toHaveText([/MASIK TESZT/, /Új étterem/])
  await page.keyboard.press('Escape')
  for (const path of ['teszt', 'teszt/orders', 'teszt/devices', 'teszt/settings', 'nincs-ilyen-etterem']) {
    await page.goto(`/dashboard/${path}`)
    await expect(page.getByRole('alert')).toHaveText('Ehhez a helyszínhez nincs jogosultságod.')
    for (const id of ['kpi-today', 'order-log', 'devices', 'settings']) await expect(page.getByTestId(id)).toHaveCount(0)
  }
})

test('a munkatárs (staff) csak a Rendelésnaplót és az Eszközöket látja; a többi címről a naplóra kerül', async ({ page }) => {
  await login(page, USERS.staff)
  await expect(page).toHaveURL(/\/dashboard\/teszt\/orders$/)
  await expect(page.getByTestId('venue-name')).toHaveText('TESZT')
  await expect(page.getByTestId('venue-role')).toHaveText('Munkatárs')
  await expect(page.getByTestId('staff-note')).toBeVisible()
  await expect(page.getByTestId('order-log')).toBeVisible()
  await expect(nav(page).getByRole('link')).toHaveText(['Rendelésnapló', 'Eszközök'])
  for (const id of ['daily-chart', 'statuses']) await expect(page.getByTestId(id)).toHaveCount(0)
  for (const section of ['appearance', 'settings', 'billing'] as const) {
    await go(page, section)
    await expect(page).toHaveURL(/\/dashboard\/teszt\/orders$/)
  }
  // a régi Ételgombok cím az Eszközökre irányít (azt a staff is látja, de szerkesztés nélkül)
  await page.goto('/dashboard/teszt/buttons')
  await expect(page).toHaveURL(/\/dashboard\/teszt\/devices$/)
  await go(page, 'devices')
  await expect(page.getByTestId('pair')).toBeVisible()
  await expect(page.getByTestId('device-row').filter({ hasText: 'Teszt TV' })).toBeVisible()
  // a másik étteremhez nincs köze
  await page.goto('/dashboard/teszt-masik')
  await expect(page.getByRole('alert')).toHaveText('Ehhez a helyszínhez nincs jogosultságod.')
})

test('superadmin: Minden étterem oldal (összesítők, szűrők, keresés), Megnyitás, étteremváltó, az utolsó választás megmarad', async ({ page }) => {
  await login(page, USERS.admin)
  await page.goto('/dashboard/admin')
  await waitHydrated(page)
  await expect(page.getByTestId('platform-title')).toHaveText('Minden étterem')
  for (const id of ['tot-venues', 'tot-active', 'tot-open', 'tot-tv', 'tot-today']) await expect(page.getByTestId(id)).toBeVisible()
  const table = page.getByTestId('venue-table')
  await expect(table.getByTestId('venue-row').filter({ has: page.getByRole('cell', { name: 'MASIK TESZT', exact: true }) })).toBeVisible()
  await expect(table.getByTestId('venue-row').filter({ has: page.getByRole('cell', { name: 'TESZT', exact: true }) })).toBeVisible()
  // szűrők: a próbaidő és a lejárt fizetés a 7/d-ig üres
  await table.getByRole('button', { name: 'Próbaidő' }).click()
  await expect(table.getByText('Nincs ilyen étterem.')).toBeVisible()
  await table.getByRole('button', { name: 'Aktív' }).click()
  await expect(table.getByTestId('venue-row').filter({ has: page.getByRole('cell', { name: 'MASIK TESZT', exact: true }) })).toBeVisible()
  await table.getByLabel('Étterem keresése').fill('masik')
  await expect(table.getByTestId('venue-row')).toHaveCount(1)
  await table.getByRole('link', { name: 'Megnyitás' }).click()
  await expect(page.getByTestId('venue-name')).toHaveText('MASIK TESZT', { timeout: 20_000 })
  await expect(page.getByTestId('venue-role')).toHaveText('Szuperadmin')

  // étteremváltó kereséssel → TESZT
  await page.getByTestId('venue-switcher').click()
  const menu = page.getByTestId('switcher-menu')
  await menu.getByLabel('Étterem keresése').fill('tesz')
  await menu.getByRole('menuitem', { name: /^TESZT/ }).click()
  await expect(page).toHaveURL(/\/dashboard\/teszt$/)
  await expect(page.getByTestId('venue-name')).toHaveText('TESZT')
  // a /dashboard az utoljára választott étterembe visz
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/dashboard\/teszt$/)
  // nem superadmin nem nyithatja meg az áttekintést
})

test('a "Minden étterem" oldal csak superadminnak nyílik meg', async ({ page }) => {
  await login(page, USERS.owner)
  await page.goto('/dashboard/admin')
  await expect(page.getByRole('alert')).toHaveText('Ehhez a helyszínhez nincs jogosultságod.')
  await expect(page.getByTestId('venue-table')).toHaveCount(0)
})

test('telefonon a menü felülre kerül, a táblázat vízszintesen görgethető', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, USERS.admin)
  await page.goto('/dashboard/admin')
  await waitHydrated(page)
  const side = (await page.getByTestId('sidebar').boundingBox())!
  const title = (await page.getByTestId('platform-title').boundingBox())!
  expect(side.width).toBeGreaterThan(380) // teljes szélesség
  expect(side.y + side.height).toBeLessThanOrEqual(title.y) // a tartalom fölött
  // maga az oldal nem görget oldalra, a táblázat igen
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const tableScrolls = await page.getByTestId('venue-table').evaluate((card) =>
    [card, ...card.querySelectorAll('*')].some((e) => getComputedStyle(e).overflowX === 'auto' && e.scrollWidth > e.clientWidth),
  )
  expect(tableScrolls).toBe(true)
  await page.setViewportSize({ width: 1366, height: 900 })
})

test('kilépés után a dashboard újra belépést kér, és a régi süti sem jó többé', async ({ page, browser, baseURL }) => {
  await login(page, USERS.owner)
  const cookies = await page.context().cookies()
  await expect(page.getByTestId('venue-name')).toBeVisible()
  // a Kilépés a profilmenüben van (a bal menü alján, az e-mail címre kattintva nyílik)
  await page.getByRole('button', { name: 'Profil' }).click()
  await page.getByRole('menuitem', { name: 'Kilépés' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.goto('/dashboard/teszt')
  await expect(page).toHaveURL(/\/login\?redirect=/)
  // a kilépés előtti süti egy másik böngészőben sem enged be (a szerveren törlődött a munkamenet)
  const other = await browser.newContext({ baseURL })
  await other.addCookies(cookies)
  const p = await other.newPage()
  await p.goto('/dashboard/teszt')
  await expect(p).toHaveURL(/\/login\?redirect=/)
  await other.close()
  forgetSession(USERS.owner)
})

test('ételgombok: új RAMEN gomb a dashboardon → megjelenik a pulton (billentyű: R), és a TV-n a nevével', async ({ page, browser, baseURL }) => {
  test.setTimeout(60_000)
  // tiszta kezdés: alap gombok (PIZZA, GRILL PULT, NO ICON)
  const reset = await browser.newContext({ baseURL })
  await pultOpen(reset.request)
  venueDb({ foodButtons: DEFAULT_SETTINGS.foodButtons, multiFood: false })
  await reset.request.post('/api/venues/teszt/clear')

  await login(page, USERS.owner)
  await go(page, 'devices')
  const card = page.getByTestId('food-buttons')
  await expect(card.getByTestId('food-row')).toHaveCount(3)
  await card.getByRole('button', { name: /Új gomb/ }).click()
  await card.getByLabel('4. gomb ikonja').click()
  await page.getByRole('option', { name: 'Ramen' }).click()
  await card.getByLabel('4. gomb neve (magyar)').fill('ramen')
  await expect(card.getByLabel('4. gomb neve (magyar)')).toHaveValue('RAMEN') // nagybetűre vált
  await expect(card.getByLabel('4. gomb billentyűje')).toHaveValue('R') // a névből jön
  await card.getByRole('button', { name: 'Ételgombok mentése' }).click()
  await expect(page.getByText('Ételgombok mentve')).toBeVisible()
  // az új gomb csak a kipipált pultokon látszik: a „Pult 1”-en kipipáljuk
  const pult1 = page.getByTestId('pult-card').filter({ has: page.getByRole('heading', { name: 'Pult 1', exact: true }) })
  await pult1.getByRole('button', { name: 'Szerkesztés' }).click()
  await page.getByTestId('pult-edit').getByLabel('RAMEN', { exact: true }).check()
  await page.getByTestId('pult-edit').getByRole('button', { name: 'Mentés' }).click()
  await expect(pult1.locator('[data-button]')).toHaveCount(4)

  // pult (a reset kontextus már be van lépve) + TV (ugyanabban a böngészőben: a pult munkamenetével kap adatot)
  const pultPage = await reset.newPage()
  await pultPage.goto('/admin/teszt')
  const ramen = pultPage.locator('#foods .food').filter({ hasText: 'RAMEN' })
  await expect(ramen).toBeVisible({ timeout: 6_000 })
  await expect(ramen).toContainText('R')
  const tv = await reset.newPage()
  await tv.goto('/display/teszt')

  await pultPage.locator('body').click({ position: { x: 5, y: 5 } })
  await pultPage.keyboard.type('77')
  await pultPage.keyboard.press('r')
  await expect(ramen).toHaveAttribute('aria-pressed', 'true')
  await pultPage.keyboard.press('Enter')
  await expect(tv.locator('#grid .card[data-num="77"] .cap')).toHaveText('RAMEN', { timeout: 20_000 }) // a TV 3 mp-enként kérdez
  await expect(tv.locator('#grid .card[data-num="77"] .ic svg')).toHaveCount(1)

  venueDb({ foodButtons: DEFAULT_SETTINGS.foodButtons })
  await reset.close()
})

test('ételgombok: hibás szerkesztés (egyforma billentyű) nem menthető', async ({ page }) => {
  await login(page, USERS.owner)
  await go(page, 'devices')
  const card = page.getByTestId('food-buttons')
  await card.getByLabel('2. gomb billentyűje').fill('P') // ugyanaz, mint a PIZZA-é
  await expect(card.getByRole('alert')).toContainText('gyorsbillentyű')
  await expect(card.getByRole('button', { name: 'Ételgombok mentése' })).toBeDisabled()
})

test('várakozó feliratok: saját felirat a TV-n, 0 feliratnál csak ikonok, majd vissza a beépítettekre', async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000)
  const ctx = await browser.newContext({ baseURL })
  await pultOpen(ctx.request)
  await ctx.request.post('/api/venues/teszt/clear')
  venueDb({ waitTexts: null })
  const tv = await ctx.newPage()
  await tv.goto('/display/teszt')
  await expect(tv.locator('#grid .card.wait')).toBeVisible()

  await login(page, USERS.owner)
  await go(page, 'appearance') // 5. szakasz: a várakozó feliratok a Megjelenés oldalon
  const card = page.getByTestId('wait-texts')
  await expect(card.getByTestId('wait-row')).toHaveCount(7) // a beépített feliratok
  // mind törlése → csak ikonok
  for (let i = 0; i < 7; i++) await card.getByLabel('1. felirat törlése').click()
  await expect(card.getByText('Nincs felirat')).toBeVisible()
  await card.getByRole('button', { name: 'Feliratok mentése' }).click()
  await expect(page.getByText('Várakozó feliratok mentve')).toBeVisible()
  await expect(tv.locator('#grid .card.wait .cap')).toHaveCount(0, { timeout: 20_000 })
  await expect(tv.locator('#grid .card.wait .ic svg')).toHaveCount(4)

  // egy saját felirat
  await card.getByRole('button', { name: 'Új felirat' }).click()
  await card.getByLabel('1. felirat (magyar)').fill('mindjárt jön!')
  await card.getByRole('button', { name: 'Feliratok mentése' }).click()
  await expect(tv.locator('#grid .card.wait .cap')).toHaveText('MINDJÁRT JÖN!', { timeout: 20_000 })

  // vissza a beépítettekre
  await card.getByRole('button', { name: 'Vissza a beépítettekre' }).click()
  await card.getByRole('button', { name: 'Feliratok mentése' }).click()
  await expect(page.getByText('Várakozó feliratok mentve').first()).toBeVisible()
  const snap = await (await ctx.request.get('/api/venues/teszt/snapshot')).json()
  expect(snap.data.venue.waitTexts).toBeNull()
  await ctx.close()
})

test('profilmenü: szerepkör, angol nyelv a fióknál tárolva (újratöltés után is), a belépés oldal is angol lesz', async ({ page }) => {
  test.setTimeout(90_000) // két belépés, újratöltés és kilépés
  await login(page, USERS.owner)
  await go(page, '')
  await page.getByRole('button', { name: 'Profil' }).click()
  const menu = page.getByTestId('profile-menu')
  await expect(menu).toContainText(USERS.owner)
  await expect(menu).toContainText('Étterem fiók')
  await page.getByRole('menuitemradio', { name: 'English' }).click()

  await expect(nav(page).getByRole('link', { name: 'Devices', exact: true })).toBeVisible()
  await expect(page.getByTestId('kpi-today')).toContainText('Today')
  // a fióknál van: újratöltés után is angol
  await page.reload()
  await waitHydrated(page)
  await expect(nav(page).getByRole('link', { name: 'Settings', exact: true })).toBeVisible()

  // kilépés után a belépés oldal is angol (a böngésző megjegyzi)
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  forgetSession(USERS.owner)

  // vissza magyarra (a fiókon is)
  await page.getByRole('button', { name: 'HU', exact: true }).click()
  await login(page, USERS.owner)
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitemradio', { name: 'Magyar' }).click()
  await expect(nav(page).getByRole('link', { name: 'Eszközök', exact: true })).toBeVisible()
})

test('belépés oldal: HU / EN váltó', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('button', { name: 'Belépés' })).toBeEnabled()
  await page.getByRole('button', { name: 'EN', exact: true }).click()
  await expect(page.getByLabel('Email')).toBeVisible()
  await expect(page.getByLabel('Password')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await page.getByRole('button', { name: 'HU', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Belépés' })).toBeVisible()
})

test('várakozó feliratok: magyar–angol pár jelölve (fejléc, HU/EN címke, leírás); NO ICON rövid felirattal', async ({ page }) => {
  await login(page, USERS.owner)
  await go(page, 'appearance') // 5. szakasz: a várakozó feliratok a Megjelenés oldalon
  const wait = page.getByTestId('wait-texts')
  await expect(wait).toContainText('magyar–angol szövegpár')
  await expect(wait).toContainText('Magyar szöveg')
  await expect(wait).toContainText('Angol párja')
  await expect(wait.getByTestId('wait-row').first()).toContainText('HU')
  await expect(wait.getByTestId('wait-row').first()).toContainText('EN')

  // az ételgombok az Eszközök oldalon maradtak
  await go(page, 'devices')
  const food = page.getByTestId('food-buttons')
  await food.getByLabel('3. gomb ikonja').click()
  await expect(page.getByRole('option', { name: 'NO ICON', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('regisztráció (7/c): megerősítés nélkül nincs munkamenet, és nem lehet belépni; a szerepkör nem adható meg kívülről', async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  const email = e2eEmail('api')
  const res = await api.post('/api/auth/sign-up/email', {
    data: { email, password: 'valami-jelszo-123', name: 'x', platformRole: 'superadmin' },
  })
  // a platformRole nem bemenet: vagy elutasítja, vagy figyelmen kívül hagyja – superadmin semmiképp nem lesz
  if (res.ok()) expect((await res.json()).user?.platformRole ?? 'user').not.toBe('superadmin')
  expect((await api.storageState()).cookies.some((c) => c.name.includes('session_token') && c.value)).toBe(false)
  const signIn = await api.post('/api/auth/sign-in/email', { data: { email, password: 'valami-jelszo-123' } })
  expect(signIn.status()).toBe(403)
  await api.dispose()
})

test('elszigetelés: a TV és a pult oldalra nem kerül Tailwind', async ({ page, baseURL }) => {
  // a pult belépő nélkül a dashboardra irányítana (2. szakasz) – a teszt a valódi pult oldalt méri
  await grantEntry(page.context(), baseURL!)
  for (const path of ['/display/teszt', '/admin/teszt']) {
    await page.goto(path)
    if (path === '/admin/teszt') await expect(page.locator('#splash')).toBeVisible({ timeout: 15_000 })
    const sheets = await page.evaluate(() => [...document.styleSheets].map((s) => s.href ?? 'inline'))
    expect(sheets.some((h) => h.includes('dashboard')), `${path}: ${sheets.join(', ')}`).toBe(false)
    const twVars = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-primary'))
    expect(twVars.trim(), path).toBe('')
  }
})

test('a dashboardon nincs JavaScript hiba (minden menüpont)', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await login(page, USERS.owner)
  for (const section of ['', 'orders', 'devices', 'appearance', 'buttons', 'settings', 'billing'] as const) {
    await go(page, section)
    await expect(page.getByTestId('venue-name')).toBeVisible()
  }
  await go(page, 'orders')
  await page.getByRole('tab', { name: '7 nap' }).click()
  await page.waitForTimeout(1_000)
  expect(errors).toEqual([])
})

/** Üres böngésző-állapot: a config storageState-je (teszt TV token) ide ne kerüljön át. */
const NO_TV = { cookies: [], origins: [] }

test('TV párosítás: új TV kódot mutat → az Eszközökön jóváhagyva elindul; letiltás, engedélyezés, törlés', async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000)
  // egy vadonatúj TV: saját böngésző, a teszt TV fejléce nélkül
  const tvCtx = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 }, storageState: NO_TV })
  const tv = await tvCtx.newPage()
  await tv.goto('/display/teszt')
  await expect(tv.getByTestId('pairing')).toBeVisible({ timeout: 10_000 })
  const code = (await tv.getByTestId('pairing-code').innerText()).replace(/\s/g, '')
  expect(code).toMatch(/^[0-9]{6}$/)
  // újratöltés után ugyanaz a kód látszik (nem kér újat)
  await tv.reload()
  await expect(tv.getByTestId('pairing-code')).toHaveText(`${code.slice(0, 3)} ${code.slice(3)}`)

  await login(page, USERS.owner)
  await go(page, 'devices')
  await page.getByLabel('Kód a TV-ről').fill(`${code.slice(0, 3)} ${code.slice(3)}`)
  await page.getByLabel('A TV neve').fill('Terasz TV')
  await page.getByRole('button', { name: 'Párosítás' }).click()
  await expect(page.getByText('Terasz TV párosítva')).toBeVisible()
  const row = page.getByTestId('device-row').filter({ hasText: 'Terasz TV' })
  await expect(row).toBeVisible()

  // a TV magától elindul (a következő lekérésnél), a kódképernyő eltűnik
  await expect(tv.getByTestId('pairing')).toHaveCount(0, { timeout: 10_000 }) // párosításra várva 5 mp-enként néz
  await expect(tv.locator('#tv')).toBeVisible()
  // újratöltés után is párosítva marad (a token a böngészőben van)
  await tv.reload()
  await expect(tv.locator('#tv')).toBeVisible()
  await page.waitForTimeout(2_500)
  await expect(tv.getByTestId('pairing')).toHaveCount(0)
  await page.reload()
  await expect(row).toContainText('Online')

  // letiltás → a TV leáll
  await row.getByRole('button', { name: 'Letiltás' }).click()
  await expect(page.getByText('Terasz TV letiltva')).toBeVisible()
  await expect(row).toContainText('Letiltva')
  await expect(tv.getByTestId('device-disabled')).toBeVisible({ timeout: 20_000 })
  // engedélyezés → újra megy
  await row.getByRole('button', { name: 'Engedélyezés' }).click()
  await expect(tv.getByTestId('device-disabled')).toHaveCount(0, { timeout: 20_000 })

  // törlés → a TV új kódot kér (újra párosítani kell)
  page.once('dialog', (d) => void d.accept())
  await row.getByRole('button', { name: 'Törlés' }).click()
  await expect(page.getByText('Terasz TV törölve')).toBeVisible()
  await expect(tv.getByTestId('pairing')).toBeVisible({ timeout: 20_000 })
  await expect(tv.getByTestId('pairing-code')).not.toHaveText(`${code.slice(0, 3)} ${code.slice(3)}`)
  await tvCtx.close()
})

test('TV párosítás: a másik étterem kódját nem lehet jóváhagyni', async ({ page, browser, baseURL }) => {
  const tvCtx = await browser.newContext({ baseURL, storageState: NO_TV })
  const tv = await tvCtx.newPage()
  await tv.goto('/display/teszt-masik')
  await expect(tv.getByTestId('pairing')).toBeVisible({ timeout: 10_000 })
  const code = (await tv.getByTestId('pairing-code').innerText()).replace(/\s/g, '')

  await login(page, USERS.owner)
  await go(page, 'devices')
  await page.getByLabel('Kód a TV-ről').fill(code)
  await page.getByLabel('A TV neve').fill('Lopott TV')
  await page.getByRole('button', { name: 'Párosítás' }).click()
  await expect(page.getByText('Nincs ilyen kód, vagy lejárt')).toBeVisible()
  await expect(tv.getByTestId('pairing')).toBeVisible()
  await tvCtx.close()
})

export type { APIRequestContext }
