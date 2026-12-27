// A TV új elemeinek referenciaképei (2026-11-27): új logó, pizza ikon, GRILL PULT felirat, várakozó képernyő.
// Szándékos kinézetváltozás után a referenciaképek frissítése: npx playwright test display-look --update-snapshots
import { expect, test, type Page } from '@playwright/test'
import { type Scene, setScene } from './helpers'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })

const freeze = () => {
  Math.random = () => 0.25
  window.requestAnimationFrame = () => 0
}

async function shoot(page: Page, scene: Scene) {
  await setScene(page.request, { ...scene, theme: scene.theme ?? 'lila', multi: true })
  await page.addInitScript(freeze)
  await page.goto('/display/teszt')
  await page.evaluate(async () => {
    await document.fonts.load('16px "Press Start 2P"')
    await document.fonts.ready
  })
  if (scene.open === false) await expect(page.locator('body')).toHaveClass(/closed/)
  else if (scene.orders.length === 0) await expect(page.locator('#grid .card.wait')).toBeVisible()
  else await expect(page.locator('#grid .card[data-num]')).toHaveCount(Math.min(9, scene.orders.length))
  await page.waitForTimeout(300)
}

const scenes: Record<string, Scene> = {
  'varakozo': { orders: [] },
  'pizza-grill': { orders: [['12', ['pizza']], ['15', ['burger']], ['7', []], ['101', ['pizza', 'burger']]] },
  'angol': { orders: [['42', ['burger']], ['43', ['pizza']]], lang: 'en' },
  'zarva': { orders: [], open: false },
  // a minimál és az élénk TV-téma (a lila = az eredeti, azt a fentiek védik)
  'minimal-rendelesek': { orders: [['12', ['pizza']], ['15', ['burger']], ['7', []], ['101', ['pizza', 'burger']]], theme: 'minimal' },
  'minimal-varakozo': { orders: [], theme: 'minimal' },
  'elenk-rendelesek': { orders: [['12', ['pizza']], ['15', ['burger']], ['7', []], ['101', ['pizza', 'burger']]], theme: 'elenk' },
  'elenk-varakozo': { orders: [], theme: 'elenk' },
}

for (const [name, scene] of Object.entries(scenes)) {
  test(`TV referenciakép: ${name}`, async ({ page }) => {
    await shoot(page, scene)
    await expect(page).toHaveScreenshot(`tv-${name}.png`, { animations: 'disabled', caret: 'hide', maxDiffPixels: 0 })
  })
}
