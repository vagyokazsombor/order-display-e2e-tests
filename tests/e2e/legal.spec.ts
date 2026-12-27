// Jogi oldalak (7/f): ÁSZF, adatkezelési tájékoztató, impresszum – helyőrző szöveggel, a lábléceből elérhetők.
import { test, expect } from '@playwright/test'

const PAGES = [
  { link: 'ÁSZF', path: '/aszf', heading: 'Általános Szerződési Feltételek' },
  { link: 'Adatkezelés', path: '/adatkezeles', heading: 'Adatkezelési tájékoztató' },
  { link: 'Impresszum', path: '/impresszum', heading: 'Impresszum' },
]

for (const p of PAGES) {
  test(`${p.path}: betölt hiba nélkül, helyőrző jelzéssel, a keresők nem indexelik`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    const res = await page.goto(p.path)
    expect(res?.status()).toBe(200)
    await expect(page).toHaveTitle(`${p.heading} · PIXQ`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(p.heading)
    await expect(page.getByTestId('legal-placeholder')).toContainText('helyőrző szöveg')
    expect(await page.getByTestId('legal-fill').count()).toBeGreaterThan(0)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
    // a lábléc ugyanaz, mint a főoldalon: a többi jogi oldal innen is elérhető
    const footer = page.getByRole('navigation', { name: 'Jogi információk' })
    for (const other of PAGES) await expect(footer.getByRole('link', { name: other.link })).toHaveAttribute('href', other.path)
    expect(errors).toEqual([])
  })
}

test('a főoldal láblécéből mindhárom jogi oldal megnyílik, és onnan vissza lehet jutni', async ({ page }) => {
  for (const p of PAGES) {
    await page.goto('/')
    await page.getByRole('navigation', { name: 'Jogi információk' }).getByRole('link', { name: p.link }).click()
    await expect(page).toHaveURL(p.path)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(p.heading)
    await page.getByRole('link', { name: '← Vissza a főoldalra' }).click()
    await expect(page).toHaveURL('/')
  }
})

test('az ÁSZF az adatkezelési tájékoztatóra és az impresszumra hivatkozik', async ({ page }) => {
  await page.goto('/aszf')
  const main = page.getByRole('main')
  await expect(main.getByRole('link', { name: 'impresszumban' })).toHaveAttribute('href', '/impresszum')
  await expect(main.getByRole('link', { name: 'adatkezelési tájékoztató' })).toHaveAttribute('href', '/adatkezeles')
})
