// Pult fejlesztés 7. szakasz – a tesztétterem seed szkriptje: idempotens (kétszer futtatva sincs duplikátum), a 4
// munkatárs és az admin be tud lépni és látja a tesztéttermet, és mindkét tesztpult megnyitható a saját PIN-jével.
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { type Seeded, expect, test } from './seeded'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.use({ viewport: { width: 1366, height: 900 } })

/** Sorok száma a helyi D1 adatbázisban (csak olvasás). */
function counts(slug: string) {
  const dir = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject'
  const file = readdirSync(dir)
    .filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
    .map((f) => join(dir, f))
    .find((f) => {
      const db = new DatabaseSync(f, { readOnly: true })
      try {
        return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pults'").get()
      } finally {
        db.close()
      }
    })!
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const one = (sql: string) => (db.prepare(sql).get(slug) as { n: number }).n
    return {
      venues: one('SELECT count(*) AS n FROM venues WHERE slug = ?'),
      orgs: one('SELECT count(*) AS n FROM "organization" WHERE slug = ?'),
      pults: one('SELECT count(*) AS n FROM pults WHERE venue_id = (SELECT id FROM venues WHERE slug = ?)'),
      members: one('SELECT count(*) AS n FROM "member" WHERE "organizationId" = (SELECT organization_id FROM venues WHERE slug = ?)'),
      users: (db.prepare(`SELECT count(*) AS n FROM "user" WHERE email LIKE '%@pixq.test'`).get() as { n: number }).n,
      accounts: (
        db.prepare(`SELECT count(*) AS n FROM "account" a JOIN "user" u ON u.id = a."userId" WHERE u.email LIKE '%@pixq.test'`).get() as {
          n: number
        }
      ).n,
    }
  } finally {
    db.close()
  }
}

async function loggedIn(browser: Browser, baseURL: string, user: Seeded['users']['admin']) {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1366, height: 900 } })
  const page = await ctx.newPage()
  await login(page, user.email, user.password, { expectSuccess: true })
  return page
}

async function openPult(page: Page, seeded: Seeded, pult: 'pizza' | 'grill', pin: string) {
  await page.goto(`/dashboard/${seeded.slug}/devices`)
  await waitHydrated(page)
  const row = page
    .getByTestId('pult-card')
    .filter({ has: page.getByRole('heading', { name: seeded.pults[pult].name, exact: true }) })
  const [popup] = await Promise.all([page.waitForEvent('popup'), row.getByRole('button', { name: 'Megnyitás' }).click()])
  await expect(popup).toHaveURL(new RegExp(`/admin/${seeded.slug}$`))
  await expect(popup.locator('#splash')).toBeVisible({ timeout: 15_000 })
  await popup.click('#power')
  for (const d of pin) await popup.click(`#pinK [data-p="${d}"]`)
  return popup
}

test('a seed kétszer futtatva sem hoz létre duplikátumot, és a belépések nem változnak', async ({ seeded }) => {
  const env = { ...process.env, CI: 'true' }
  execSync('node scripts/seed-test.ts --local --quiet', { env, stdio: 'ignore' })
  const first = counts(seeded.slug)
  execSync('node scripts/seed-test.ts --local --quiet', { env, stdio: 'ignore' })
  expect(counts(seeded.slug)).toEqual(first)
  expect(first).toEqual({ venues: 1, orgs: 1, pults: 2, members: 5, users: 5, accounts: 5 })
  // a mentett jelszavak és PIN-ek maradtak
  const again = (await import('./seeded')).loadSeeded()
  expect(again).toEqual(seeded)
})

test('a 4 munkatárs és az admin be tud lépni, és látja a tesztéttermet', async ({ browser, baseURL, seeded }) => {
  for (const [key, user] of Object.entries(seeded.users)) {
    const page = await loggedIn(browser, baseURL!, user)
    await page.goto(`/dashboard/${seeded.slug}`)
    await waitHydrated(page)
    // a munkatárs kezdőlapja a Rendelésnapló, az adminé az Áttekintés
    await expect(page).toHaveURL(new RegExp(`/dashboard/${seeded.slug}${user.role === 'staff' ? '/orders' : ''}$`))
    await expect(page.getByTestId('venue-name'), key).toHaveText(seeded.name)
    await expect(page.getByTestId('venue-role'), key).toHaveText(user.role === 'admin' ? 'Admin' : 'Munkatárs')
    await page.context().close()
  }
})

test('mindkét tesztpult megnyitható a saját PIN-jével (a másikéval nem), és a saját gombjait mutatja', async ({ browser, baseURL, seeded }) => {
  for (const [pult, user, other] of [
    ['pizza', seeded.users.pizza1, 'grill'],
    ['grill', seeded.users.grill1, 'pizza'],
  ] as const) {
    const page = await loggedIn(browser, baseURL!, user)
    // a másik pult PIN-je nem nyitja
    const wrong = await openPult(page, seeded, pult, seeded.pults[other].pin)
    await expect(wrong.locator('#pinM')).not.toBeEmpty()
    await expect(wrong.locator('#admin')).toBeHidden()
    await wrong.close()
    // a sajátja igen
    const ok = await openPult(page, seeded, pult, seeded.pults[pult].pin)
    await expect(ok.locator('#admin')).toBeVisible({ timeout: 10_000 })
    await expect(ok.locator('#foods .food span')).toHaveText(seeded.pults[pult].buttons.map((b) => new RegExp(`^${b}`)), {
      timeout: 10_000,
    })
    await ok.click('#infoBtn2')
    await expect(ok.locator('#iWho')).toContainText(`${seeded.pults[pult].name} · megnyitotta: ${user.email.split('@')[0]} (Munkatárs)`)
    await page.context().close()
  }
})
