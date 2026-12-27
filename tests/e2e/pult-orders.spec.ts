// Pult fejlesztés 3. szakasz – rendelések és jogosultságok pultonként, a helyi "teszt" helyszínen.
// Két pult: „Pult 1” (0000, minden gomb) és „Grill” (5555, csak GRILL PULT). A pultokat munkatárs (staff) vagy admin
// „nyitja meg” (a belépő a helyi adatbázisba kerül, lásd helpers.ts), utána a valódi PIN-es nyitás jön.
import { expect, test, type APIRequestContext } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { DEFAULT_SETTINGS, addPultDb, pultOpen, resetPultsDb, resetVenue, venueDb } from './helpers'
import { TV_HEADERS } from './tv-token'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 60_000 })

const base = '/api/venues/teszt'
type Ctx = APIRequestContext
let staff1: Ctx, staff2: Ctx, admin1: Ctx

const submit = (c: Ctx, number: string, foods: string[] = []) => c.post(`${base}/submit`, { data: { number, foods } })
const tvOrders = async (c: Ctx) => {
  const res = await c.get(`${base}/snapshot`, { headers: TV_HEADERS })
  expect(res.status()).toBe(200)
  return (await res.json()).data.orders as Array<{ id: string; number: string; pultName: string | null }>
}
const open = async (playwright: typeof import('@playwright/test').request, baseURL: string | undefined, pin: string, pult: string, role: 'staff' | 'admin') => {
  const c = await playwright.newContext({ baseURL })
  expect((await pultOpen(c, pin, 'teszt', pult, role)).ok()).toBe(true)
  return c
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api) // zárva, üres, alap gombok
  await api.dispose()
  venueDb({ foodButtons: DEFAULT_SETTINGS.foodButtons })
  resetPultsDb()
  await addPultDb('Grill', '5555', ['burger'])
  staff1 = await open(playwright.request, baseURL, '0000', 'Pult 1', 'staff')
  staff2 = await open(playwright.request, baseURL, '5555', 'Grill', 'staff')
  admin1 = await open(playwright.request, baseURL, '0000', 'Pult 1', 'admin')
})
test.afterAll(async () => {
  for (const c of [staff1, staff2, admin1]) await c?.dispose()
  resetPultsDb()
})

test('két pult ugyanazt a számot kiírhatja; mindkettő megjelenik a TV snapshotban, a pult nevével', async () => {
  expect((await (await submit(staff1, '12', ['pizza'])).json()).data.kind).toBe('created')
  expect((await (await submit(staff2, '12', ['burger'])).json()).data.kind).toBe('created')
  const tv = await tvOrders(staff1)
  expect(tv.filter((o) => o.number === '12').map((o) => o.pultName)).toEqual(['Pult 1', 'Grill'])
})

test('ugyanazon a pulton újra beütve a szám átadódik – a másik pult rendelése marad', async () => {
  const again = (await (await submit(staff1, '12')).json()).data
  expect(again.kind).toBe('picked_up')
  const tv = await tvOrders(staff1)
  expect(tv.filter((o) => o.number === '12').map((o) => o.pultName)).toEqual(['Grill'])
})

test('a munkatárs pultja a másik pult rendelését nem adhatja át (403); az admin által nyitott pult igen', async ({ browser, baseURL }) => {
  const grill12 = (await tvOrders(staff1)).find((o) => o.number === '12')!
  const denied = await staff1.post(`${base}/pickup`, { data: { orderId: grill12.id } })
  expect(denied.status()).toBe(403)
  expect((await denied.json()).error.reason).toBe('forbidden')
  // a saját pultja (Grill) visszavonhatná, a másik nem: restore is 403
  expect((await staff1.post(`${base}/restore`, { data: { orderIds: [grill12.id] } })).status()).toBe(403)

  // a felületen: a Grill rendelése a Pult 1 munkatársánál tiltott „Átadva ✕”, mellette a pult neve; nincs Nap zárása
  await submit(staff1, '15', ['pizza'])
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1366, height: 768 } })
  expect((await pultOpen(ctx.request, '0000', 'teszt', 'Pult 1', 'staff')).ok()).toBe(true)
  const page = await ctx.newPage()
  await page.goto('/admin/teszt')
  await expect(page.locator('#admin')).toBeVisible({ timeout: 15_000 })
  const other = page.locator('#orders .ord').filter({ has: page.locator('.opult') })
  await expect(other).toHaveCount(1, { timeout: 10_000 })
  await expect(other.locator('.opult')).toHaveText('Grill')
  await expect(other.locator('[data-del]')).toBeDisabled()
  const own = page.locator('#orders .ord').filter({ hasNot: page.locator('.opult') })
  await expect(own.locator('[data-del]')).toBeEnabled()
  await page.click('#infoBtn2')
  await expect(page.locator('#closeDay')).toBeHidden()
  await ctx.close()

  // az admin által megnyitott pult átadhatja
  const ok = await admin1.post(`${base}/pickup`, { data: { orderId: grill12.id } })
  expect(ok.status()).toBe(200)
  expect((await ok.json()).data.status).toBe('picked_up')
})

test('„Mind törlése” a munkatárs pultján csak a saját rendeléseket törli; az admin által nyitotton mindet', async () => {
  await admin1.post(`${base}/clear`) // tiszta lap
  await submit(staff2, '31', ['burger'])
  await submit(staff2, '32', ['burger'])
  await submit(staff1, '33')
  const mine = (await (await staff2.post(`${base}/clear`)).json()).data
  expect(mine.cancelled).toHaveLength(2)
  expect((await tvOrders(staff1)).map((o) => o.number)).toEqual(['33'])

  await submit(staff2, '34', ['burger'])
  expect((await (await admin1.post(`${base}/clear`)).json()).data.cancelled).toHaveLength(2)
  expect(await tvOrders(staff1)).toEqual([])
})

test('„Nap zárása”: a munkatárs pultjáról 403; a dashboard Áttekintés oldaláról (admin) működik', async ({ page }) => {
  await submit(staff1, '41')
  const denied = await staff1.post(`${base}/close`)
  expect(denied.status()).toBe(403)
  expect((await denied.json()).error.reason).toBe('forbidden')

  await login(page, USERS.owner)
  await page.goto('/dashboard/teszt')
  await waitHydrated(page)
  const card = page.getByTestId('close-day')
  await expect(card).toBeVisible()
  // dupla megerősítés: első kattintás élesít, a második után megerősítő ablak
  await card.getByRole('button', { name: 'Nap zárása' }).click()
  await expect(card.getByRole('button', { name: 'Biztos? Kattints újra' })).toBeVisible()
  page.once('dialog', (d) => void d.accept())
  await card.getByRole('button', { name: 'Biztos? Kattints újra' }).click()
  await expect(page.getByText(/Nap lezárva – 1 rendelés törölve/)).toBeVisible()

  // a helyszín zárva, a rendelések eltűntek, minden pult kilépett
  expect(await tvOrders(admin1)).toEqual([])
  for (const c of [staff1, staff2, admin1]) {
    expect((await (await c.get(`${base}/session`)).json()).data).toMatchObject({ entry: false, valid: false })
    expect((await submit(c, '42')).status()).toBe(401)
  }
})

test('a munkatárs nem éri el a dashboard Nap zárását (az Áttekintés oldal sem látszik neki)', async ({ page }) => {
  await login(page, USERS.staff)
  await page.goto('/dashboard/teszt')
  await expect(page).toHaveURL(/\/dashboard\/teszt\/orders$/)
  await expect(page.getByTestId('close-day')).toHaveCount(0)
})

test('sok kint lévő rendelés (120): a „Mind törlése” és a Nap zárása a valódi D1-en is megy (max. 100 paraméter / lekérdezés)', async ({ playwright, baseURL }) => {
  const admin = await open(playwright.request, baseURL, '0000', 'Pult 1', 'admin')
  for (let i = 0; i < 120; i++) expect((await submit(admin, String(101 + i))).ok()).toBe(true)
  expect((await tvOrders(admin)).length).toBe(120)
  const cleared = await admin.post(`${base}/clear`)
  expect(cleared.status(), await cleared.text()).toBe(200)
  expect((await cleared.json()).data.cancelled).toHaveLength(120)
  expect(await tvOrders(admin)).toEqual([])

  for (let i = 0; i < 110; i++) await submit(admin, String(301 + i))
  const closed = await admin.post(`${base}/close`)
  expect(closed.status(), await closed.text()).toBe(200)
  expect((await closed.json()).data.cancelled).toBe(110)
  await admin.dispose()
})
