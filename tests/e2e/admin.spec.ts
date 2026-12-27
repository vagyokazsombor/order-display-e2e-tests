// Elfogadási teszt: 2 pult + 1 TV, mindegyik külön böngészőben (külön sütikkel), a helyi "teszt" helyszínen.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { grantEntry, pultOpen, resetVenue, venueDb } from './helpers'
import { tvStorage } from './tv-token'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 90_000 }) // a TV 3 mp-enként kérdez: egy-egy teszt több TV-várakozást is tartalmaz

const PIN = '0000'
const SYNC = { timeout: 6_000 } // pult polling: 2 mp + tartalék
// a TV nyitva 3 mp-enként kérdez, zárva 60 mp-enként (biztonsági előfeltétel); a tűz animáció kb. 5 mp
const TV_SYNC = { timeout: 20_000 }
const TV_CLOSED_SYNC = { timeout: 65_000 }
const TV_BURN = { timeout: 25_000 }

async function newPage(browser: Browser, baseURL: string | undefined, viewport = { width: 1280, height: 800 }) {
  // a TV a párosított teszt TV-ként kér adatot (7/b); a pultnak ez nem számít, neki a PIN utáni süti kell
  const ctx = await browser.newContext({ baseURL, viewport, storageState: tvStorage(baseURL!) })
  // 2. szakasz: a pult csak a dashboardról nyitható meg – a teszt pultok belépőt kapnak (mintha a „Megnyitás”-ból jönnének)
  await grantEntry(ctx, baseURL!)
  return ctx.newPage()
}
async function enterPin(page: Page, pin = PIN) {
  await page.click('#power')
  await expect(page.locator('#pin')).toBeVisible()
  for (const d of pin) await page.click(`#pinK [data-p="${d}"]`)
}
async function sendNumber(page: Page, num: string, foods: string[] = []) {
  for (const d of num) await page.click(`#keys [data-k="${d}"]`)
  for (const f of foods) await page.click(`#foods [data-f="${f}"]`)
  await page.click('#send')
}
const listItem = (page: Page, num: string) => page.locator('#orders').getByRole('img', { name: num, exact: true })
const tvCard = (tv: Page, num: string) => tv.locator(`#grid .card[data-num="${num}"]`)

let pult1: Page, pult2: Page, tv: Page

test.beforeAll(async ({ browser, playwright, baseURL }) => {
  // tiszta kezdés: zárva, üres
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  await api.dispose()

  pult1 = await newPage(browser, baseURL)
  pult2 = await newPage(browser, baseURL)
  tv = await newPage(browser, baseURL, { width: 1920, height: 1080 })
  await tv.goto('/display/teszt')
  await pult1.goto('/admin/teszt')
  await pult2.goto('/admin/teszt')
})
test.afterAll(async () => {
  for (const p of [pult1, pult2, tv]) await p?.context().close()
})

test('zárva: mindkét pult a kezdőképernyőt, a TV statikus zajt mutat', async () => {
  for (const p of [pult1, pult2]) {
    await expect(p.locator('#splash')).toBeVisible()
    await expect(p.locator('#admin')).toBeHidden()
  }
  await expect(tv.locator('#noise')).toBeVisible()
})

test('hibás PIN: rázás + „Hibás kód”, nem nyit ki', async () => {
  await enterPin(pult1, '1234')
  await expect(pult1.locator('#pinM')).toHaveText('Hibás kód')
  await expect(pult1.locator('#splash')).toBeVisible()
  await pult1.click('#pinX')
})

test('nyitás az 1. pulton: admin betölt, a TV-n eltűnik a zaj', async () => {
  test.setTimeout(90_000)
  await enterPin(pult1)
  await expect(pult1.locator('#admin')).toBeVisible()
  await expect(pult1.locator('#power')).toHaveAttribute('aria-checked', 'true')
  await expect(tv.locator('#noise')).toBeHidden(TV_CLOSED_SYNC) // a zárt TV 60 mp-enként néz rá
  await expect(tv.locator('#grid .card.wait')).toBeVisible()
})

test('a 2. pult PIN nélkül nem lát bele; PIN után ugyanazt látja', async () => {
  await pult2.reload()
  await expect(pult2.locator('#splash')).toBeVisible()
  await enterPin(pult2)
  await expect(pult2.locator('#admin')).toBeVisible()
})

test('kiírás az 1. pulton → megjelenik a 2. pulton és a TV-n ("egy étel" mód: a második választás lecseréli az elsőt)', async () => {
  await sendNumber(pult1, '47', ['pizza', 'burger'])
  await expect(pult1.locator('#msg')).toHaveText('47 kiírva ✓')
  await expect(listItem(pult1, '47')).toBeVisible()
  await expect(listItem(pult2, '47')).toBeVisible(SYNC)
  await expect(tvCard(tv, '47')).toBeVisible(TV_SYNC)
  await expect(tv.locator(`${'#grid .card[data-num="47"]'} .cap`)).toHaveText('GRILL PULT')
})

test('"több étel" mód (dashboardon kapcsolva): két étel is mehet egy számhoz', async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await pultOpen(api, PIN)
  venueDb({ multiFood: true }) // a dashboardon kapcsolják (a pult API-ján nem állítható)
  await pult1.waitForTimeout(2_500) // a pult a következő pollingnál kapja meg
  await sendNumber(pult1, '48', ['pizza', 'burger'])
  await expect(tv.locator('#grid .card[data-num="48"] .cap')).toHaveText('PIZZA + GRILL PULT', TV_SYNC)
  venueDb({ multiFood: false })
  await api.dispose()
  // takarítás: a 48 átadva
  await sendNumber(pult1, '48')
  await expect(tvCard(tv, '48')).toHaveCount(0, TV_BURN)
})

test('billentyűzetről is megy: 12, P, Enter', async () => {
  await pult2.locator('body').click({ position: { x: 5, y: 5 } })
  await pult2.keyboard.type('12')
  await pult2.keyboard.press('p')
  await pult2.keyboard.press('Enter')
  await expect(listItem(pult1, '12')).toBeVisible(SYNC)
  await expect(tvCard(tv, '12')).toBeVisible(TV_SYNC)
})

test('ugyanaz a szám újra a 2. pulton → átadás, mindenhol eltűnik', async () => {
  await sendNumber(pult2, '47')
  await expect(pult2.locator('#msg')).toHaveText('47 átadva ✓')
  await expect(listItem(pult2, '47')).toHaveCount(0)
  await expect(listItem(pult1, '47')).toHaveCount(0, SYNC)
  await expect(tvCard(tv, '47')).toHaveCount(0, TV_BURN) // a tűz animáció után
})

test('visszavonás a 2. pulton → a 47 mindenhol visszajön', async () => {
  await expect(pult2.locator('#undo')).toBeVisible()
  await pult2.click('#undo')
  await expect(listItem(pult2, '47')).toBeVisible()
  await expect(listItem(pult1, '47')).toBeVisible(SYNC)
  await expect(tvCard(tv, '47')).toBeVisible(TV_SYNC)
})

test('„Átadva ✕” gomb az 1. pulton → mindenhol eltűnik', async () => {
  const card = pult1.locator('#orders .ord').filter({ has: pult1.getByRole('img', { name: '12', exact: true }) })
  await card.locator('[data-del]').click()
  await expect(listItem(pult1, '12')).toHaveCount(0)
  await expect(listItem(pult2, '12')).toHaveCount(0, SYNC)
  await expect(tvCard(tv, '12')).toHaveCount(0, TV_BURN)
})

test('nyelvváltás az 1. pulton → a 2. pult és a TV is angolra vált', async () => {
  await pult1.locator('#admin .lang [data-l="en"]').click()
  await expect(pult1.locator('#send')).toHaveText('GO ▶')
  await expect(pult2.locator('#send')).toHaveText('GO ▶', SYNC)
  await expect(tv.locator('.tvh h2')).toHaveText('ORDERS READY', TV_SYNC)
  await pult1.locator('#admin .lang [data-l="hu"]').click()
  await expect(tv.locator('.tvh h2')).toHaveText('KÉSZ RENDELÉSEK', TV_SYNC)
})

test('feliratok: a kapcsoló a másik pulton is átáll; a FUN mód már nincs a pulton (4. szakasz)', async () => {
  // a FUN kapcsoló és az effektek kikerültek az Info panelből (az 5. szakaszban a dashboardra kerülnek)
  await pult1.click('#infoBtn2')
  await expect(pult1.locator('#info')).toBeVisible()
  await expect(pult1.locator('#fun, #fxList')).toHaveCount(0)
  await pult1.click('#infoX')

  await pult2.click('#caps')
  await expect(pult1.locator('#caps')).toHaveAttribute('aria-checked', 'false', SYNC)
  await expect(tv.locator('#grid')).toHaveClass(/nocap/, TV_SYNC)
})

test('Mind törlése (dupla kattintás) → üres lista mindenhol', async () => {
  await sendNumber(pult1, '5')
  await expect(listItem(pult2, '5')).toBeVisible(SYNC)
  await pult1.click('#clear')
  await expect(pult1.locator('#clear')).toHaveText('Biztos? Kattints újra')
  await pult1.click('#clear')
  await expect(pult1.locator('#orders .emp')).toBeVisible()
  await expect(pult2.locator('#orders .emp')).toBeVisible(SYNC)
  await expect(tv.locator('#grid .card.wait')).toBeVisible(TV_BURN)
})

test('megszűnt belépő: a pult magától a dashboardra megy (onnan a belépéshez), újra megnyitva PIN után megy tovább', async ({ baseURL }) => {
  await pult2.context().clearCookies()
  // a pult 2 mp-en belül észreveszi (401 a lekérésre); belépő nélkül a dashboardra, kijelentkezve onnan a /login-ra
  await expect(pult2).toHaveURL(/[/]login/, SYNC)
  // újra „megnyitják” (belépő), PIN, és megy tovább
  await grantEntry(pult2.context(), baseURL!)
  await pult2.goto('/admin/teszt')
  await enterPin(pult2)
  await expect(pult2.locator('#admin')).toBeVisible()
})

test('nap zárása a 2. pulton (Info, dupla ZÁRÁS) → mindkét pult munkamenete megszűnik (dashboardra mennek), TV zaj', async () => {
  await sendNumber(pult1, '33')
  await expect(tvCard(tv, '33')).toBeVisible(TV_SYNC)
  await pult2.click('#infoBtn2')
  await pult2.click('#closeDay')
  await expect(pult2.locator('#closeDay')).toHaveText('BIZTOS? NYOMD MEG ÚJRA')
  await pult2.click('#closeDay')
  // 2. szakasz: a Nap zárása után minden pult munkamenet érvénytelen – a pultok a dashboardra mennek (ott /login)
  await expect(pult2).toHaveURL(/[/]login/, SYNC)
  await expect(pult1).toHaveURL(/[/]login/, SYNC)
  await expect(tv.locator('#noise')).toBeVisible(TV_SYNC)
  await expect(tvCard(tv, '33')).toHaveCount(0)
})

test('nincs JavaScript hiba a pulton', async ({ browser, baseURL }) => {
  const p = await newPage(browser, baseURL)
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await p.goto('/admin/teszt')
  await enterPin(p)
  await expect(p.locator('#admin')).toBeVisible()
  await sendNumber(p, '1', ['pizza'])
  await expect(listItem(p, '1')).toBeVisible()
  await p.waitForTimeout(3_000)
  expect(errors).toEqual([])
  await p.context().close()
})
