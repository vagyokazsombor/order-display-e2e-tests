// Pult fejlesztés 5. szakasz – a FUN mód, az effektek, a „Feliratok a TV-n” kapcsoló és a várakozó feliratok a
// Megjelenés oldalon. A helyi "teszt" helyszínen fut. (A várakozó felirat → TV teszt: dashboard.spec.ts.)
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { pultOpen, resetVenue, venueDb } from './helpers'
import { TV_HEADERS } from './tv-token'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 60_000 })
test.use({ viewport: { width: 1366, height: 900 } })

const base = '/api/venues/teszt'
const tvVenue = async (request: APIRequestContext) => {
  const res = await request.get(`${base}/snapshot`, { headers: TV_HEADERS })
  expect(res.status()).toBe(200)
  return (await res.json()).data.venue as { fun: boolean; fx: Record<string, boolean>; captions: boolean }
}
const appearance = async (page: Page) => {
  await page.goto('/dashboard/teszt/appearance')
  await waitHydrated(page)
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api) // fun: false, minden effekt be, feliratok be
  await api.dispose()
})
test.afterAll(() => venueDb({ fun: false, fx: { fire: true, pac: true, beer: true, chef: true, coon: true, shot: true, fall: true } }))

test('a FUN kapcsoló és az effektek a dashboardról állíthatók, és megjelennek a TV snapshotjában', async ({ page, request }) => {
  await login(page, USERS.owner)
  await appearance(page)
  const card = page.getByTestId('fun-card')
  await expect(card.getByRole('switch', { name: 'FUN mód' })).toHaveAttribute('aria-checked', 'false')
  await card.getByRole('switch', { name: 'FUN mód' }).click()
  await expect(page.getByText('FUN mód bekapcsolva')).toBeVisible()
  await card.getByRole('switch', { name: 'Sör' }).click()
  await expect(card.getByRole('switch', { name: 'Sör' })).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Animációk mentve')).toBeVisible()

  const v = await tvVenue(request)
  expect(v.fun).toBe(true)
  expect(v.fx).toMatchObject({ beer: false, fire: true, pac: true })

  // újratöltés után is így látszik (az adatbázisból)
  await page.reload()
  await waitHydrated(page)
  await expect(card.getByRole('switch', { name: 'FUN mód' })).toHaveAttribute('aria-checked', 'true')
  await expect(card.getByRole('switch', { name: 'Sör' })).toHaveAttribute('aria-checked', 'false')
})

test('a pult settings API fun / fx mezőkkel 400-at ad, és semmi nem változik', async ({ playwright, baseURL, request }) => {
  const pult = await playwright.request.newContext({ baseURL })
  expect((await pultOpen(pult)).ok()).toBe(true)
  const before = await tvVenue(request)
  for (const body of [{ fun: false }, { fx: { ...before.fx, fire: false } }, { lang: 'hu', fun: false }]) {
    const res = await pult.post(`${base}/settings`, { data: body })
    expect(res.status(), JSON.stringify(body)).toBe(400)
    expect((await res.json()).error._tag).toBe('ValidationError')
  }
  const after = await tvVenue(request)
  expect({ fun: after.fun, fx: after.fx }).toEqual({ fun: before.fun, fx: before.fx })
  await pult.dispose()
})

test('„Feliratok a TV-n”: a dashboardról és a pultról is ugyanazt az értéket állítja', async ({ page, browser, baseURL, request }) => {
  // a pult (PIN-nel megnyitva), a fejlécében a kapcsoló
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1366, height: 768 } })
  expect((await pultOpen(ctx.request)).ok()).toBe(true)
  const pult = await ctx.newPage()
  await pult.goto('/admin/teszt')
  await expect(pult.locator('#admin')).toBeVisible({ timeout: 15_000 })
  await expect(pult.locator('#caps')).toHaveAttribute('aria-checked', 'true')

  // dashboard → ki: a TV és a pult is átáll
  await login(page, USERS.owner)
  await appearance(page)
  const sw = page.getByTestId('captions-switch')
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await sw.click()
  await expect(page.getByText('Feliratok kikapcsolva')).toBeVisible()
  expect((await tvVenue(request)).captions).toBe(false)
  await expect(pult.locator('#caps')).toHaveAttribute('aria-checked', 'false', { timeout: 6_000 })

  // pult → be: a dashboard is ezt mutatja
  await pult.click('#caps')
  await expect.poll(async () => (await tvVenue(request)).captions).toBe(true)
  await page.reload()
  await waitHydrated(page)
  await expect(page.getByTestId('captions-switch')).toHaveAttribute('aria-checked', 'true')
  await ctx.close()
})

test('a várakozó feliratok a Megjelenés oldalon vannak; a munkatárs nem éri el az oldalt', async ({ page, browser, baseURL }) => {
  await login(page, USERS.owner)
  await appearance(page)
  await expect(page.getByTestId('wait-texts')).toBeVisible()
  // a munkatárs külön böngészőben
  const ctx = await browser.newContext({ baseURL })
  const staff = await ctx.newPage()
  await login(staff, USERS.staff)
  await staff.goto('/dashboard/teszt/appearance')
  await expect(staff).toHaveURL(/\/dashboard\/teszt\/orders$/)
  await ctx.close()
})
