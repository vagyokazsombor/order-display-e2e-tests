// Közös fixture a több-pultos tesztekhez (7. szakasz): a `npm run seed:test` tesztétterme, a 2 pultja (saját PIN-nel)
// és az 5 tesztfelhasználója (4 munkatárs + 1 admin). A belépéseket a seed menti a Gitből kizárt
// test-credentials.local.json fájlba; a globális előkészítés (global-setup.ts) minden futás előtt lefuttatja.
// Használat:
//   import { test, expect } from './seeded'
//   test('…', async ({ page, seeded }) => { await login(page, seeded.users.pizza1.email, seeded.users.pizza1.password, { expectSuccess: true }) })
import { existsSync, readFileSync } from 'node:fs'
import { test as base } from '@playwright/test'

export { expect } from '@playwright/test'

export const SEEDED_SLUG = 'teszt-etterem'
const FILE = 'test-credentials.local.json'

type SeededUser = { readonly email: string; readonly password: string; readonly role: 'staff' | 'admin' }
type SeededPult = { readonly name: string; readonly pin: string; readonly buttons: ReadonlyArray<string> }
export type Seeded = {
  readonly slug: string
  readonly name: string
  readonly users: Readonly<Record<'pizza1' | 'pizza2' | 'grill1' | 'grill2' | 'admin', SeededUser>>
  readonly pults: Readonly<Record<'pizza' | 'grill', SeededPult>>
}

/** A seed által mentett helyi belépések (ha nincsenek: előbb `npm run seed:test`). */
export function loadSeeded(): Seeded {
  if (!existsSync(FILE)) throw new Error(`Nincs ${FILE} – futtasd: npm run seed:test`)
  const local = (JSON.parse(readFileSync(FILE, 'utf8')) as { local?: { slug: string; users: Record<string, string>; pins: Record<string, string> } }).local
  if (!local || local.slug !== SEEDED_SLUG) throw new Error(`A ${FILE} nem a helyi ${SEEDED_SLUG} belépéseit tartalmazza – futtasd: npm run seed:test`)
  const user = (name: string, role: SeededUser['role']): SeededUser => ({ email: `${name}@pixq.test`, password: local.users[name]!, role })
  return {
    slug: SEEDED_SLUG,
    name: 'Teszt Étterem',
    users: {
      pizza1: user('teszt.pizza1', 'staff'),
      pizza2: user('teszt.pizza2', 'staff'),
      grill1: user('teszt.grill1', 'staff'),
      grill2: user('teszt.grill2', 'staff'),
      admin: user('teszt.admin', 'admin'),
    },
    pults: {
      pizza: { name: 'Teszt Pizza pult', pin: local.pins.pizza!, buttons: ['PIZZA', 'NO ICON'] },
      grill: { name: 'Teszt Grill pult', pin: local.pins.grill!, buttons: ['GRILL PULT', 'NO ICON'] },
    },
  }
}

/** A Playwright `test`, kiegészítve a `seeded` fixture-rel. */
export const test = base.extend<{ seeded: Seeded }>({
  // eslint-disable-next-line no-empty-pattern
  seeded: async ({}, use) => use(loadSeeded()),
})
