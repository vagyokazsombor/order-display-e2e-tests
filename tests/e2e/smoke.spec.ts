// Csak olvasó füstpróba – az éles címen is futtatható, nem ír semmit:
//   $env:BASE_URL='https://<your-host>'; $env:SMOKE_SLUG='<venue>'; npx playwright test smoke
import { expect, test } from '@playwright/test'

const slug = process.env.SMOKE_SLUG ?? 'teszt'

test('a TV oldal betölt, hiba nélkül', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`/display/${slug}`)
  await expect(page.locator('#tv')).toBeVisible()
  await expect(page.locator('.tvh h2')).toHaveText(/KÉSZ RENDELÉSEK|ORDERS READY/)
  await expect(page.locator('#notfound')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('a pult oldal betölt: belépő nélkül (nem a dashboardról nyitva) a dashboardra, onnan a belépéshez irányít', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`/admin/${slug}`)
  // a pult a böngészős kódban kérdezi le a belépőt – hidegindításnál ez pár másodperc is lehet
  await expect(page).toHaveURL(new RegExp(`/login\\?redirect=%2Fdashboard%2F${slug}$`), { timeout: 15_000 })
  expect(errors).toEqual([])
})

test('írás munkamenet nélkül: 401', async ({ request }) => {
  const res = await request.post(`/api/venues/${slug}/clear`)
  expect(res.status()).toBe(401)
})
