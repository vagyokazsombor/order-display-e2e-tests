// Közös belépési segédek a Playwright tesztekhez (dashboard.spec, signup.spec).
import { expect, type Page } from '@playwright/test'
import { TEST_PASSWORD } from './global-setup'

// A Better Auth belépési korlátja (néhány próba / 10 mp) miatt felhasználónként csak egyszer lépünk be ténylegesen;
// utána a munkamenet sütijét újrahasznosítjuk, ahogy egy valódi böngésző is tenné.
export const sessions = new Map<string, Awaited<ReturnType<import('@playwright/test').BrowserContext['cookies']>>>()

/**
 * Belépés. Az alap teszt jelszóval (vagy expectSuccess-szel) sikert vár, és a munkamenetet újrahasznosítja;
 * más jelszóval csak beküldi az űrlapot (a hibás jelszó tesztekhez).
 */
/** A munkamenet elfelejtése (kilépés után). */
export const forgetSession = (email: string, password = TEST_PASSWORD) => sessions.delete(`${email}|${password}`)

export async function login(
  page: Page,
  email: string,
  password = TEST_PASSWORD,
  opts: { expectSuccess?: boolean; remember?: boolean; fresh?: boolean } = {},
) {
  const success = opts.expectSuccess ?? password === TEST_PASSWORD
  const key = `${email}|${password}`
  // fresh / remember: mindig valódi belépés (a munkamenetet nem osztjuk meg más tesztekkel)
  const reuse = success && !opts.fresh && opts.remember === undefined
  const saved = reuse ? sessions.get(key) : undefined
  if (saved) {
    await page.context().addCookies(saved)
    await page.goto('/dashboard')
    if (new URL(page.url()).pathname !== '/login') return waitHydrated(page)
    sessions.delete(key) // a munkamenet közben lejárt / kilépett
  }
  await uiLogin(page, email, password, opts.remember)
  if (success) {
    // a Better Auth belépési korlátja (pár próba / 10 mp): ha beleütközünk, kivárjuk és újrapróbáljuk
    const limited = page.getByText('Túl sok próbálkozás')
    for (let i = 0; i < 3; i++) {
      const ok = await Promise.race([
        page.waitForURL(/\/dashboard/, { timeout: 20_000 }).then(() => true, () => false),
        limited.waitFor({ timeout: 20_000 }).then(() => false, () => false),
      ])
      if (ok) break
      await page.waitForTimeout(11_000)
      await uiLogin(page, email, password, opts.remember)
    }
    await page.waitForURL(/\/dashboard/)
    if (reuse) sessions.set(key, await page.context().cookies())
    await waitHydrated(page)
  }
}
/** Megvárja, hogy a dashboard interaktív legyen (a React átvette az oldalt). */
// hidegindításkor a fejlesztői szerver első alkalommal fordítja a grafikon-csomagokat, ez eltarthat pár másodpercig
export const waitHydrated = (page: Page) => expect(page.locator('[data-hydrated="true"]')).toBeAttached({ timeout: 30_000 })

export async function uiLogin(page: Page, email: string, password: string, remember = false) {
  await page.goto('/login')
  // megvárjuk, hogy az oldal interaktív legyen (a gomb addig le van tiltva)
  await expect(page.getByRole('button', { name: 'Belépés' })).toBeEnabled()
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Jelszó').fill(password)
  await page.getByLabel('Emlékezz rám ezen a gépen').setChecked(remember)
  await page.getByRole('button', { name: 'Belépés' }).click()
}
