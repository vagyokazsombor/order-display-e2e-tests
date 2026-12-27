// A pult referenciaképei 1366×768-ban, mindhárom színtémában (alap: minimal; ?theme=elenk | lila).
// Szándékos kinézetváltozás után a referenciaképek frissítése: npx playwright test admin-look --update-snapshots
import { expect, test, type Page } from '@playwright/test'
import { grantEntry, setScene } from './helpers'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 })

const freeze = () => {
  Math.random = () => 0.25
  window.requestAnimationFrame = () => 0
}
const fonts = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.load('16px "Press Start 2P"')
    await document.fonts.load('500 16px "Pixelify Sans"')
    await document.fonts.load('700 16px "Pixelify Sans"')
    await document.fonts.ready
  })
// 4 képpont tűrés: a „TV” betűk élsimítása futásonként 1–2 képpontot ingadozik (2026-11-28); minden nagyobb eltérés hiba
const shot = { animations: 'disabled', caret: 'hide', maxDiffPixels: 4 } as const
// 4. szakasz: a fejléc órája a referenciaképeken mindig ugyanazt mutatja (12:34 Budapesten)
const FIXED_TIME = new Date('2026-11-27T11:34:00Z')

const orders = [
  ['12', ['pizza']],
  ['15', ['burger']],
  ['7', []],
  ['101', ['pizza', 'burger']],
  ['33', ['burger']],
  ['41', ['pizza']],
] as Array<[string, Array<'pizza' | 'burger'>]>

for (const theme of ['minimal', 'elenk', 'lila'] as const) {
  const q = theme === 'minimal' ? '' : `?theme=${theme}`

  test(`pult referenciakép: ${theme} – admin`, async ({ page }) => {
    await setScene(page.request, { multi: true, orders })
    await page.clock.setFixedTime(FIXED_TIME)
    await page.addInitScript(freeze)
    await page.goto(`/admin/teszt${q}`)
    // a csomag első tesztje: a fejlesztői szerver ilyenkor még fordítja az oldalt
    await expect(page.locator('#orders .ord')).toHaveCount(orders.length, { timeout: 20_000 })
    await fonts(page)
    for (const d of '27') await page.click(`#keys [data-k="${d}"]`)
    await page.click('#foods [data-f="pizza"]')
    await page.mouse.move(0, 0)
    // az óra a logó mellett, és nem töri meg a fejlécet 1366×768-on (egy sor, nem lóg a jobb oldali gombokra)
    await expect(page.locator('#clock')).toHaveText('12:34')
    const [clock, h1, buttons, top] = await Promise.all(
      ['#clock', '.top h1', '.top .topb', '.top'].map((sel) => page.locator(sel).first().boundingBox()),
    )
    expect(clock!.x + clock!.width).toBeLessThan(buttons!.x)
    expect(clock!.y).toBeGreaterThanOrEqual(h1!.y)
    expect(clock!.y + clock!.height).toBeLessThanOrEqual(h1!.y + h1!.height + 1)
    expect(top!.height).toBeLessThan(80)
    await expect(page).toHaveScreenshot(`admin-${theme}.png`, shot)
  })

  test(`pult referenciakép: ${theme} – kezdőképernyő`, async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL, viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 })
    await grantEntry(ctx, baseURL!) // a dashboardról megnyitva, PIN előtt (2. szakasz)
    const page = await ctx.newPage()
    await page.addInitScript(freeze)
    await page.goto(`/admin/teszt${q}`)
    await expect(page.locator('#splash')).toBeVisible()
    await fonts(page)
    await expect(page).toHaveScreenshot(`splash-${theme}.png`, shot)
    await ctx.close()
  })
}

test('pult referenciakép: Info panel (minimal)', async ({ page }) => {
  // a számláló a Nap zárása óta számol: előtte lezárjuk a napot, így a képen mindig 0 áll
  await setScene(page.request, { multi: true, orders: [], open: false })
  await setScene(page.request, { multi: true, orders: [] })
  await page.clock.setFixedTime(FIXED_TIME)
  await page.addInitScript(freeze)
  await page.goto('/admin/teszt')
  await expect(page.locator('#admin')).toBeVisible()
  await fonts(page)
  await page.click('#infoBtn2')
  await expect(page.locator('#info')).toBeVisible()
  await expect(page.locator('#iCountL')).toHaveText('Ma kiadott rendelések ezen a pulton:')
  await expect(page.locator('#iCountN')).toHaveText('0')
  await expect(page).toHaveScreenshot('info-minimal.png', shot)
})

test('kompakt: 6 ételgomb (a maximum) is kifér 1366×768-on, a GYERÜNK is látszik', async ({ page }) => {
  await setScene(page.request, { legacy: true, orders: [] }) // 6 gomb
  await page.goto('/admin/teszt')
  await expect(page.locator('#foods .food')).toHaveCount(6)
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0)
  for (const b of await page.locator('#foods .food, #send').evaluateAll((els) => els.map((e) => e.getBoundingClientRect())))
    expect(b.bottom, 'a gomb a képernyőn belül').toBeLessThanOrEqual(768)
  // minden gomb legalább 48 px magas (érintőképernyő)
  for (const h of await page.locator('#foods .food').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(h).toBeGreaterThanOrEqual(48)
})

test('kompakt: 1366×768-on 12 kiadott szám görgetés nélkül látszik', async ({ page }) => {
  const many = Array.from({ length: 12 }, (_, i) => [String(10 + i), i % 2 ? ['pizza'] : ['burger']]) as typeof orders
  await setScene(page.request, { multi: true, orders: many })
  await page.goto('/admin/teszt')
  await expect(page.locator('#orders .ord')).toHaveCount(12)
  // az oldal maga nem görget
  const scroll = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
  expect(scroll).toBeLessThanOrEqual(0)
  // mind a 12 kártya száma a képernyőn belül van
  for (const box of await page.locator('#orders .ord > svg').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().bottom)))
    expect(box).toBeLessThanOrEqual(768)
})
