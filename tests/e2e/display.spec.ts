// A TV nézet működése (valódi animációkkal, teszt mód nélkül), a helyi "teszt" helyszínen.
import { expect, test } from '@playwright/test'
import { pultOpen, setScene, venueDb } from './helpers'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 90_000 }) // a TV 3 mp-enként kérdez: egy-egy teszt több TV-várakozást is tartalmaz
test.use({ viewport: { width: 1920, height: 1080 } })

const card = (num: string) => `#grid .card[data-num="${num}"]`
// a TV nyitva 3 mp-enként kérdez (biztonsági előfeltétel), zárva 60 mp-enként
const TV_SYNC = { timeout: 20_000 }
const TV_CLOSED_SYNC = { timeout: 65_000 }
const submit = (request: import('@playwright/test').APIRequestContext, number: string, foods: string[] = []) =>
  request.post('/api/venues/teszt/submit', { data: { number, foods } })

test('kiírás → pár mp-en belül megjelenik a TV-n; ugyanaz a szám újra → leég és eltűnik', async ({ page, request }) => {
  test.setTimeout(60_000)
  await setScene(request, { legacy: true, orders: [['5', ['taco']]] })
  await page.goto('/display/teszt')
  await expect(page.locator(card('5'))).toBeVisible()

  await submit(request, '47', ['pizza', 'burger'])
  await expect(page.locator(card('47'))).toBeVisible(TV_SYNC)
  await expect(page.locator(card('47'))).toHaveClass(/new/) // villogó új kártya
  await expect(page.locator(`${card('47')} .cap`)).toHaveText('PIZZA + GRILL PULT')

  await submit(request, '47')
  await expect(page.locator(`${card('47')}.burn`)).toBeVisible(TV_SYNC) // tűz animáció
  await expect(page.locator(card('47'))).toHaveCount(0, { timeout: 10_000 })
  await expect(page.locator(card('5'))).toBeVisible()
})

test('kioszk: nincs görgetősáv, a kurzor rejtve, egérmozgásra előjönnek a gombok', async ({ page, request }) => {
  await setScene(request, { legacy: true, orders: [['1', []]] })
  await page.goto('/display/teszt')
  await expect(page.locator(card('1'))).toBeVisible()
  const dims = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    sh: document.documentElement.scrollHeight,
    cw: document.documentElement.clientWidth,
    ch: document.documentElement.clientHeight,
  }))
  expect(dims.sw).toBeLessThanOrEqual(dims.cw)
  expect(dims.sh).toBeLessThanOrEqual(dims.ch)
  expect(await page.locator('#tv').evaluate((el) => getComputedStyle(el).cursor)).toBe('none')

  await page.mouse.move(500, 500)
  await page.mouse.move(600, 600)
  await expect(page.locator('#tv')).toHaveClass(/ctl/)
  await expect(page.locator('#fs')).toHaveText('Teljes képernyő')
  // a TV-ről nem lehet a pultra váltani (két külön link)
  await expect(page.locator('#toAdmin')).toHaveCount(0)
  await expect(page.getByText('◀ Admin')).toHaveCount(0)
})

test('eső/hó: a háttér canvas rajzol', async ({ page, request }) => {
  await setScene(request, { legacy: true, orders: [['1', []]] })
  await page.goto('/display/teszt')
  await expect
    .poll(() =>
      page.locator('#bg').evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
        let n = 0
        for (let i = 3; i < d.length; i += 4) if (d[i]) n++
        return n
      }),
    )
    .toBeGreaterThan(100)
})

test('netkiesés: az utolsó állapot marad, 45 mp után halvány jelzés, visszatéréskor eltűnik', async ({ page, request }) => {
  test.setTimeout(180_000)
  await setScene(request, { legacy: true, orders: [['8', ['hotdog']]] })
  await page.goto('/display/teszt')
  await expect(page.locator(card('8'))).toBeVisible()

  await page.route('**/api/venues/teszt/snapshot**', (r) => r.abort('internetdisconnected'))
  await page.waitForTimeout(35_000)
  await expect(page.locator('#offline')).toBeHidden() // 45 mp előtt még nincs jelzés
  await expect(page.locator('#offline')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#offline')).toHaveText('NINCS KAPCSOLAT')
  await expect(page.locator(card('8'))).toBeVisible() // az utolsó állapot maradt

  await page.unroute('**/api/venues/teszt/snapshot**')
  // hibánál a várakozás legfeljebb 60 mp-ig ritkul
  await expect(page.locator('#offline')).toBeHidden({ timeout: 65_000 })
})

test('újratöltés net nélkül: a TV az utolsó ismert állapotot mutatja', async ({ page, request }) => {
  await setScene(request, { legacy: true, orders: [['21', ['pickles']]] })
  await page.goto('/display/teszt')
  await expect(page.locator(card('21'))).toBeVisible()
  await page.route('**/api/venues/teszt/snapshot**', (r) => r.abort('internetdisconnected'))
  await page.reload()
  await expect(page.locator(card('21'))).toBeVisible()
})

test('nap zárása: a TV statikus zajra vált; nyitáskor (zárva 60 mp-es lekérdezéssel) visszajön', async ({ page, request }) => {
  test.setTimeout(120_000)
  await setScene(request, { legacy: true, orders: [['3', []]] })
  await page.goto('/display/teszt')
  await expect(page.locator(card('3'))).toBeVisible()

  await request.post('/api/venues/teszt/close')
  await expect(page.locator('body')).toHaveClass(/closed/, TV_SYNC)
  await expect(page.locator('#noise')).toBeVisible()
  await expect(page.locator('#offLogo')).toBeVisible()

  await pultOpen(request)
  await expect(page.locator('body')).not.toHaveClass(/closed/, TV_CLOSED_SYNC)
  await expect(page.locator('#grid .card.wait')).toBeVisible()
})

test('nyelvváltás és feliratok: a pultról állítva a TV is átvált', async ({ page, request }) => {
  await setScene(request, { legacy: true, orders: [['9', ['burger']]] })
  await page.goto('/display/teszt')
  await expect(page.locator('.tvh h2')).toHaveText('KÉSZ RENDELÉSEK')

  await request.post('/api/venues/teszt/settings', { data: { lang: 'en', captions: false } })
  await expect(page.locator('.tvh h2')).toHaveText('ORDERS READY', TV_SYNC)
  await expect(page.locator('#grid')).toHaveClass(/nocap/)
})

test('színtéma: a beállítás változására a TV magától átvált (lila = alap, jelző nélkül)', async ({ page, request }) => {
  test.setTimeout(60_000)
  await setScene(request, { legacy: true, orders: [['6', ['pizza']]], theme: 'lila' })
  await page.goto('/display/teszt')
  await expect(page.locator(card('6'))).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-pixq-theme', /minimal|elenk/)

  venueDb({ adminTheme: 'elenk' }) // a téma csak a dashboardról állítható
  await expect(page.locator('html')).toHaveAttribute('data-pixq-theme', 'elenk', TV_SYNC)
  expect(await page.locator('#tv').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(10, 10, 10)')

  venueDb({ adminTheme: 'minimal' })
  await expect(page.locator('html')).toHaveAttribute('data-pixq-theme', 'minimal', TV_SYNC)
  expect(await page.locator('#tv').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(17, 17, 17)')
})

test('ismeretlen helyszín: jól látható üzenet, nincs JavaScript hiba', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/display/nincs-ilyen')
  await expect(page.locator('#notfound')).toHaveText('ISMERETLEN HELYSZÍN: nincs-ilyen')
  expect(errors).toEqual([])
})

test('a TV oldalon nincs JavaScript hiba és nincs hibás hálózati kérés', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`))
  await setScene(request, { legacy: true, orders: [['1', ['taco']]] })
  await page.goto('/display/teszt')
  await expect(page.locator(card('1'))).toBeVisible()
  await page.waitForTimeout(5_000)
  expect(errors).toEqual([])
})
