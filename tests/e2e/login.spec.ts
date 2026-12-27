// Belépés gomb és fiókválasztó (/login): kijelentkezve belépőűrlap, bejelentkezve „Be vagy lépve” kártya
// „Tovább a dashboardra” és „Kijelentkezés / másik fiók” gombbal; „Emlékezz rám” (Better Auth rememberMe);
// a /dashboard/... cím belépés után visszatér oda, ahova eredetileg mentél.
import { type Browser, type Page, expect, test } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { TEST_PASSWORD, USERS } from './global-setup'

/** Új, üres böngésző (TV token és sütik nélkül). */
const freshContext = (browser: Browser, baseURL?: string) =>
  browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })

/** A nyitóoldal fejlécének „Belépés” gombja. */
const headerLogin = (page: Page) => page.getByRole('banner').getByRole('link', { name: 'Belépés', exact: true })

test('kijelentkezve a nyitóoldal Belépés gombja a belépőűrlapra visz', async ({ page }) => {
  await page.goto('/')
  await headerLogin(page).click()
  await expect(page).toHaveURL(/\/login$/)
  await waitHydrated(page)
  await expect(page.getByLabel('E-mail')).toBeVisible()
  await expect(page.getByLabel('Jelszó')).toBeVisible()
  // „Emlékezz rám” alapból kikapcsolva; elfelejtett jelszó link
  await expect(page.getByLabel('Emlékezz rám ezen a gépen')).not.toBeChecked()
  await expect(page.getByRole('link', { name: 'Elfelejtett jelszó?' })).toBeVisible()
  await expect(page.getByText('Be vagy lépve')).toHaveCount(0)
})

test('bejelentkezve a Belépés gomb a fiókválasztóra visz; a „Tovább” a legutóbbi étterem dashboardjára', async ({ page }) => {
  await login(page, USERS.multi)
  // két étterem tagja: előbb a „teszt-masik”, utána a „teszt” a legutóbbi
  for (const slug of ['teszt-masik', 'teszt']) {
    await page.goto(`/dashboard/${slug}/orders`)
    await waitHydrated(page)
    // betöltés után a böngésző még egyszer lekéri az étterem keretét (ez is menti a „legutóbbi éttermet”); ha nem
    // várjuk meg, a terhelt szerver a régi kérést a következő kör után dolgozhatja fel, és felülírja a választást
    await page.waitForLoadState('networkidle')
    await page.goto('/')
    await headerLogin(page).click()
    await expect(page).toHaveURL(/\/login$/)
    await waitHydrated(page)
    await expect(page.getByText('Be vagy lépve', { exact: true })).toBeVisible()
    const card = page.getByTestId('account-card')
    await expect(card).toContainText('Több Étterem')
    await expect(card).toContainText(USERS.multi)
    await expect(page.getByTestId('account-initials')).toHaveText('TÉ')
    // a belépőűrlap nincs itt
    await expect(page.getByLabel('Jelszó')).toHaveCount(0)
    await page.getByRole('button', { name: 'Tovább a dashboardra' }).click()
    // munkatárs: az étterem kezdőlapja nála a Rendelésnapló
    await expect(page).toHaveURL(new RegExp('/dashboard/' + slug + '/orders$'))
    // ez a betöltés is menti a „legutóbbi éttermet” (háttérkérés) – megvárjuk, mielőtt a következő kör másikat nyit
    await waitHydrated(page)
    await page.waitForLoadState('networkidle')
  }
})

test('superadminként a „Tovább” mindig a „Minden étterem” nézetre visz', async ({ page }) => {
  await login(page, USERS.admin)
  // akkor is, ha előtte egy étterembe lépett be
  await page.goto('/dashboard/teszt')
  await waitHydrated(page)
  await page.goto('/login')
  await waitHydrated(page)
  await expect(page.getByTestId('account-card')).toContainText(USERS.admin)
  await expect(page.getByTestId('account-initials')).toHaveText('TA')
  await page.getByRole('button', { name: 'Tovább a dashboardra' }).click()
  await expect(page).toHaveURL(/\/dashboard\/admin$/)
})

test('„Kijelentkezés / másik fiók”: ugyanitt a belépőűrlap jön, és a dashboard már nem érhető el', async ({ page }) => {
  await login(page, USERS.owner, undefined, { fresh: true })
  await page.goto('/login')
  await waitHydrated(page)
  await page.getByRole('button', { name: 'Kijelentkezés / másik fiók' }).click()
  await expect(page.getByLabel('Jelszó')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Belépés' })).toBeEnabled()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByTestId('account-card')).toHaveCount(0)
  await page.goto('/dashboard/teszt')
  await expect(page).toHaveURL(/\/login\?redirect=/)
  await expect(page.getByLabel('Jelszó')).toBeVisible()
})

test('„Emlékezz rám” nélkül a böngésző bezárásával megszűnik a belépés, bepipálva megmarad', async ({ page, browser, baseURL }) => {
  /** A böngésző bezárása: csak a lejárati idővel rendelkező (tartós) sütik maradnak meg. */
  const reopen = async (from: Page) => {
    const kept = (await from.context().cookies()).filter((c) => c.expires > 0)
    const ctx = await freshContext(browser, baseURL)
    await ctx.addCookies(kept)
    const p = await ctx.newPage()
    await p.goto('/dashboard/teszt')
    return { ctx, p }
  }

  // kipipálás nélkül (alapból): bezárás után újra belépést kér
  await login(page, USERS.owner, undefined, { remember: false })
  await expect(page).toHaveURL(/\/dashboard/)
  const a = await reopen(page)
  await expect(a.p).toHaveURL(/\/login\?redirect=/)
  await a.ctx.close()

  // bepipálva: bezárás után is be van lépve
  const ctx = await freshContext(browser, baseURL)
  const remembered = await ctx.newPage()
  await login(remembered, USERS.owner, undefined, { remember: true })
  await expect(remembered).toHaveURL(/\/dashboard/)
  const b = await reopen(remembered)
  await expect(b.p).toHaveURL(/\/dashboard\/teszt$/)
  await waitHydrated(b.p)
  await expect(b.p.getByTestId('venue-name')).toBeVisible()
  await b.ctx.close()
  await ctx.close()
})

test('kijelentkezve egy /dashboard/... cím a /login-ra visz, belépés után visszajön az eredeti címre', async ({ page }) => {
  await page.goto('/dashboard/teszt/orders')
  await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard%2Fteszt%2Forders$/)
  await waitHydrated(page)
  await expect(page.getByRole('button', { name: 'Belépés' })).toBeEnabled()
  await page.getByLabel('E-mail').fill(USERS.owner)
  await page.getByLabel('Jelszó').fill(TEST_PASSWORD)
  await page.getByRole('button', { name: 'Belépés' }).click()
  // a belépési korlát (pár próba / 10 mp) miatt: ha beleütközik, kivárja és újrapróbálja
  const limited = page.getByText('Túl sok próbálkozás')
  if (await limited.waitFor({ timeout: 3_000 }).then(() => true, () => false)) {
    await page.waitForTimeout(11_000)
    await page.getByRole('button', { name: 'Belépés' }).click()
  }
  await expect(page).toHaveURL(/\/dashboard\/teszt\/orders$/)
  await waitHydrated(page)
  await expect(page.getByTestId('order-log')).toBeVisible()
})
