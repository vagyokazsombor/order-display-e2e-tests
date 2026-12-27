// 7/c – önregisztráció e-mail-megerősítéssel, új étterem varázsló, jóváhagyás, munkatárs meghívása, elfelejtett jelszó.
// Helyben a levelek a fejlesztői postafiókba (dev_mail) kerülnek; a tesztek innen olvassák ki a linkeket.
import { type Browser, expect, test } from '@playwright/test'
import { login, waitHydrated } from './auth'
import { USERS } from './global-setup'
import { e2eEmail, lastMail, localLink, pultOpen } from './helpers'

test.skip(!!process.env.BASE_URL, 'Adatot ír – csak helyben fut')
test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.use({ viewport: { width: 1366, height: 900 } })

const PASSWORD = 'uj-teszt-jelszo-42'
/** Üres böngésző (a config teszt TV tokenje nélkül). */
const fresh = (browser: Browser, baseURL: string | undefined, viewport = { width: 1366, height: 900 }) =>
  browser.newContext({ baseURL, viewport, storageState: { cookies: [], origins: [] } })

async function register(page: import('@playwright/test').Page, email: string, name = 'Új Felhasználó') {
  await waitHydrated(page)
  await page.getByLabel('Név').fill(name)
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Jelszó', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Jelszó még egyszer').fill(PASSWORD)
  await page.getByRole('button', { name: 'Fiók létrehozása' }).click()
  await expect(page.getByTestId('register-done')).toContainText(email)
}

const owner = e2eEmail('tulaj')
let venueSlug = ''

test('regisztráció: megerősítő levél nélkül nem lehet belépni; a linkkel belép, és az új étterem varázslóra kerül', async ({
  browser,
  baseURL,
}) => {
  const ctx = await fresh(browser, baseURL)
  const page = await ctx.newPage()
  await page.goto('/')
  await page.getByRole('link', { name: 'Regisztráció' }).click()
  await expect(page).toHaveURL(/\/register$/)
  // eltérő jelszavak
  await waitHydrated(page)
  await page.getByLabel('E-mail').fill(owner)
  await page.getByLabel('Jelszó', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Jelszó még egyszer').fill('mas-jelszo-1234')
  await page.getByRole('button', { name: 'Fiók létrehozása' }).click()
  await expect(page.getByRole('alert')).toHaveText('A két jelszó nem egyezik.')
  await register(page, owner)

  // megerősítés előtt: nem enged be, és új levelet küld
  await page.goto('/login')
  await waitHydrated(page)
  await page.getByLabel('E-mail').fill(owner)
  await page.getByLabel('Jelszó').fill(PASSWORD)
  await page.getByRole('button', { name: 'Belépés' }).click()
  await expect(page.getByRole('alert')).toContainText('Még nem erősítetted meg')

  const mail = await lastMail(owner, 'Erősítsd meg')
  expect(mail.link).toContain('/api/auth/verify-email')
  await page.goto(localLink(mail.link, baseURL!))
  await expect(page).toHaveURL(/\/dashboard\/new$/)
  await waitHydrated(page)
  await expect(page.getByTestId('new-title')).toHaveText('Új étterem')
  await ctx.close()
})

test('új étterem varázsló: létrejön (nehezen kitalálható címmel), a létrehozó admin, jóváhagyásra vár', async ({ page }) => {
  await login(page, owner, PASSWORD, { expectSuccess: true })
  await page.goto('/dashboard/new')
  await waitHydrated(page)
  const form = page.getByTestId('new-venue')
  await form.getByLabel('Helyszín neve').fill('Próba Bisztró')
  await form.getByLabel('Város').fill('Pécs')
  await form.getByLabel('PIN (4 számjegy)').fill('1357')
  await form.getByLabel('PIN még egyszer').fill('1357')
  // ételgombok: alapból PIZZA, BURGER, NO ICON; hozzáveszünk egy RAMEN-t
  await expect(form.getByRole('checkbox', { checked: true })).toHaveCount(3)
  await form.getByRole('checkbox', { name: /Ramen/ }).click()
  await form.getByRole('button', { name: 'Étterem létrehozása' }).click()

  await expect(page).toHaveURL(/\/dashboard\/proba-bisztro-[a-z2-9]{6}$/)
  venueSlug = new URL(page.url()).pathname.split('/').pop()!
  await expect(page.getByTestId('venue-name')).toHaveText('Próba Bisztró')
  await expect(page.getByTestId('venue-role')).toHaveText('Admin')
  await expect(page.getByTestId('pending-banner')).toBeVisible()
  await expect(page.getByTestId('venue-switcher')).toContainText('Pécs')
  // az admin a teljes menüt látja, a Munkatársakkal együtt
  await expect(page.getByTestId('venue-nav').getByRole('link', { name: 'Munkatársak' })).toBeVisible()
})

test('jóváhagyásig: a TV "jóváhagyásra vár", a pult nem nyitható; a superadmin jóváhagyja, utána minden megy', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(150_000)
  // TV párosítása az új étteremhez
  const tvCtx = await fresh(browser, baseURL, { width: 1920, height: 1080 })
  const tv = await tvCtx.newPage()
  await tv.goto(`/display/${venueSlug}`)
  const code = (await tv.getByTestId('pairing-code').innerText({ timeout: 15_000 })).replace(/\s/g, '')
  await login(page, owner, PASSWORD, { expectSuccess: true })
  await page.goto(`/dashboard/${venueSlug}/devices`)
  await waitHydrated(page)
  await page.getByLabel('Kód a TV-ről').fill(code)
  await page.getByLabel('A TV neve').fill('Bisztró TV')
  await page.getByRole('button', { name: 'Párosítás' }).click()
  await expect(page.getByText('Bisztró TV párosítva')).toBeVisible()
  await expect(tv.getByTestId('pending-approval')).toBeVisible({ timeout: 15_000 })

  // pult: a helyes PIN sem nyit
  const api = await (await fresh(browser, baseURL)).request
  const res = await pultOpen(api, '1357', venueSlug)
  expect(res.status()).toBe(401)
  expect((await res.json()).error.reason).toBe('pending_approval')

  // superadmin: "Jóváhagyásra vár" szűrő, jóváhagyás
  const adminCtx = await fresh(browser, baseURL)
  const admin = await adminCtx.newPage()
  await login(admin, USERS.admin)
  await admin.goto('/dashboard/admin')
  await waitHydrated(admin)
  const table = admin.getByTestId('venue-table')
  await table.getByRole('button', { name: /Jóváhagyásra vár/ }).click()
  const row = table.getByTestId('venue-row').filter({ hasText: 'Próba Bisztró' })
  await expect(row).toContainText('Jóváhagyásra vár')
  await row.getByRole('button', { name: 'Jóváhagyás' }).click()
  await expect(admin.getByText('Próba Bisztró jóváhagyva')).toBeVisible()

  // a TV magától elindul (zárt helyszín: statikus zaj), a pult nyitható
  await expect(tv.getByTestId('pending-approval')).toHaveCount(0, { timeout: 20_000 })
  await expect(tv.locator('#noise')).toBeVisible()
  expect((await pultOpen(api, '1357', venueSlug)).ok()).toBe(true)
  await api.post(`/api/venues/${venueSlug}/close`)

  // superadmin: felfüggesztés (megerősítéssel) → a TV lezár, a pult nem nyitható; újraaktiválás → minden megy tovább
  admin.on('dialog', (d) => void d.accept())
  await table.getByRole('button', { name: 'Mind', exact: true }).click() // a jóváhagyott sor a „Mind” szűrőben látszik
  await row.getByRole('button', { name: 'Felfüggesztés' }).click()
  await expect(admin.getByText('Próba Bisztró felfüggesztve')).toBeVisible()
  await expect(row).toContainText('Felfüggesztve')
  // zárt helyszínen a TV csak 60 mp-enként kérdez – a teszt nem vár ennyit, újratölti
  await tv.reload()
  await expect(tv.locator('body')).toHaveClass(/locked/, { timeout: 20_000 })
  const locked = await pultOpen(api, '1357', venueSlug)
  expect(locked.status()).toBe(401)
  expect((await locked.json()).error.reason).toBe('suspended')
  await row.getByRole('button', { name: 'Újraaktiválás' }).click()
  await expect(admin.getByText('Próba Bisztró újraaktiválva')).toBeVisible()
  await tv.reload()
  await expect(tv.locator('body')).not.toHaveClass(/locked/, { timeout: 20_000 })
  expect((await pultOpen(api, '1357', venueSlug)).ok()).toBe(true)
  await api.post(`/api/venues/${venueSlug}/close`)
  await adminCtx.close()
  await tvCtx.close()
  await page.reload()
  await expect(page.getByTestId('pending-banner')).toHaveCount(0)
})

const invited = e2eEmail('meghivott')

test('meghívó: az admin munkatársat hív meg e-mailben → regisztrál a linkkel → elfogadja → staff', async ({ page, browser, baseURL }) => {
  await login(page, owner, PASSWORD, { expectSuccess: true })
  await page.goto(`/dashboard/${venueSlug}/members`)
  await waitHydrated(page)
  await expect(page.getByTestId('member-row')).toHaveCount(1)
  await page.getByLabel('E-mail cím').fill(invited)
  await page.getByRole('button', { name: 'Meghívó küldése' }).click()
  await expect(page.getByText(`Meghívó elküldve: ${invited}`)).toBeVisible()
  await expect(page.getByTestId('invite-row').filter({ hasText: invited })).toContainText('Munkatárs')

  const mail = await lastMail(invited, 'Meghívó')
  expect(mail.link).toMatch(/\/invite\/[0-9a-f]{64}$/)

  // a meghívott: még nincs fiókja
  const ctx = await fresh(browser, baseURL)
  const guest = await ctx.newPage()
  await guest.goto(localLink(mail.link, baseURL!))
  await waitHydrated(guest)
  await expect(guest.getByTestId('invite')).toContainText('Próba Bisztró')
  await expect(guest.getByTestId('invite')).toContainText(invited)
  await guest.getByRole('link', { name: 'Regisztráció ezzel a címmel' }).click()
  await expect(guest.getByLabel('E-mail')).toHaveValue(invited)
  await register(guest, invited, 'Pultos')
  const verify = await lastMail(invited, 'Erősítsd meg')
  await guest.goto(localLink(verify.link, baseURL!))
  // a megerősítés után a meghívóra kerül, belépve
  await expect(guest).toHaveURL(/\/invite\/[0-9a-f]{64}$/)
  await waitHydrated(guest)
  await guest.getByRole('button', { name: 'Elfogadom' }).click()
  await expect(guest).toHaveURL(new RegExp(`/dashboard/${venueSlug}/orders$`))
  await expect(guest.getByTestId('venue-role')).toHaveText('Munkatárs')
  await expect(guest.getByTestId('venue-nav').getByRole('link')).toHaveText(['Rendelésnapló', 'Eszközök'])
  // a meghívó egyszer használható
  await guest.goto(localLink(mail.link, baseURL!))
  await expect(guest.getByTestId('invite-state')).toHaveText('Ezt a meghívót már felhasználták vagy visszavonták.')
  await ctx.close()

  // az admin látja az új tagot; az utolsó admint nem lehet eltávolítani
  await page.reload()
  await waitHydrated(page)
  await expect(page.getByTestId('member-row')).toHaveCount(2)
  const me = page.getByTestId('member-row').filter({ hasText: owner })
  page.once('dialog', (d) => void d.accept())
  await me.getByRole('button', { name: 'Eltávolítás' }).click()
  await expect(page.getByText('Az utolsó admint nem lehet eltávolítani.')).toBeVisible()
})

test('elfelejtett jelszó: link e-mailben → új jelszó → a régi nem jó, az új igen', async ({ browser, baseURL }) => {
  const ctx = await fresh(browser, baseURL)
  const page = await ctx.newPage()
  await page.goto('/login')
  await waitHydrated(page)
  await page.getByRole('link', { name: 'Elfelejtett jelszó?' }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await expect(page.getByRole('button', { name: 'Link küldése' })).toBeEnabled()
  await page.getByLabel('E-mail').fill(invited)
  await page.getByRole('button', { name: 'Link küldése' }).click()
  await expect(page.getByTestId('forgot-done')).toBeVisible()
  const mail = await lastMail(invited, 'Új jelszó')
  await page.goto(localLink(mail.link, baseURL!))
  await expect(page).toHaveURL(/\/reset-password\?token=/)
  await waitHydrated(page)
  const NEW = 'egeszen-uj-jelszo-77'
  await page.getByLabel('Jelszó', { exact: true }).fill(NEW)
  await page.getByLabel('Jelszó még egyszer').fill(NEW)
  await page.getByRole('button', { name: 'Jelszó mentése' }).click()
  await expect(page.getByTestId('reset-done')).toBeVisible()

  // lejárt / hibás link
  await page.goto('/reset-password?error=INVALID_TOKEN')
  await expect(page.getByRole('alert')).toHaveText('A link lejárt vagy érvénytelen – kérj újat.')

  await login(page, invited, PASSWORD, { expectSuccess: false })
  await expect(page.getByRole('alert')).toHaveText('Hibás e-mail cím vagy jelszó.')
  await login(page, invited, NEW, { expectSuccess: true })
  await expect(page).toHaveURL(/\/dashboard/)
  await ctx.close()
})

test('a meghívó idegen fiókkal nem fogadható el; nem létező meghívó', async ({ page, browser, baseURL }) => {
  await login(page, owner, PASSWORD, { expectSuccess: true })
  await page.goto(`/dashboard/${venueSlug}/members`)
  await waitHydrated(page)
  const someone = e2eEmail('valaki')
  await page.getByLabel('E-mail cím').fill(someone)
  await page.getByRole('button', { name: 'Meghívó küldése' }).click()
  await expect(page.getByText(`Meghívó elküldve: ${someone}`)).toBeVisible()
  const mail = await lastMail(someone, 'Meghívó')
  // a tulaj (más címmel belépve) nyitja meg
  await page.goto(localLink(mail.link, baseURL!))
  await waitHydrated(page)
  await expect(page.getByRole('alert')).toContainText(`Most ezzel a fiókkal vagy belépve: ${owner}`)
  await expect(page.getByRole('button', { name: 'Elfogadom' })).toHaveCount(0)
  // visszavonás után a link már nem jó
  await page.goto(`/dashboard/${venueSlug}/members`)
  await waitHydrated(page)
  await page.getByTestId('invite-row').filter({ hasText: someone }).getByRole('button', { name: 'Visszavonás' }).click()
  await expect(page.getByText('Meghívó visszavonva')).toBeVisible()
  const ctx = await fresh(browser, baseURL)
  const guest = await ctx.newPage()
  await guest.goto(localLink(mail.link, baseURL!))
  await expect(guest.getByTestId('invite-state')).toBeVisible()
  await guest.goto(`/invite/${'0'.repeat(64)}`)
  await expect(guest.getByText('Nincs ilyen meghívó.').first()).toBeVisible()
  await ctx.close()
})
