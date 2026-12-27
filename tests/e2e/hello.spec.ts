// Alap füstpróba (helyben és élesben is): a nyitóoldal betölt, és a Worker eléri a D1 adatbázist.
import { test, expect } from '@playwright/test'

test('a /health végpont szerint a D1 adatbázis elérhető', async ({ request }) => {
  const res = await request.get('/health')
  expect(res.status()).toBe(200)
  expect(await res.json()).toEqual({ ok: true, db: true })
})

test('a nyitóoldal (landing) betölt, hiba nélkül', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Belépés', exact: true })).toHaveAttribute('href', '/login')
  await expect(page.getByTestId('walking-chef')).toBeVisible()
  expect(errors).toEqual([])
})

// 2026-11-27 döntés: a landing ne adjon ki technikai részleteket és a pult elrendezését (könnyen másolható lenne)
test('a nyitóoldalon nincs technikai részlet és pult képernyőkép', async ({ page, request }) => {
  await page.goto('/')
  const text = await page.locator('body').innerText()
  for (const forbidden of ['Android', 'linket', 'szinkronizál', 'utolsó állapot', 'eső és hó', 'helyi szerver'])
    expect(text, `nem szerepelhet: ${forbidden}`).not.toContain(forbidden)
  expect(await page.locator('img[src*="pult"]').count()).toBe(0)
  const res = await request.get('/landing/pult.png')
  expect(res.headers()['content-type'] ?? '').not.toContain('image')
})
