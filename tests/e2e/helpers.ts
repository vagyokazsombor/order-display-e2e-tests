// Közös segédek a "teszt" helyszín beállításához (helyi D1, PIN: 0000).
import { createHash, randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, type APIRequestContext, type BrowserContext } from '@playwright/test'
import { hashPin } from '../../src/domain/venues/pin'

export type Food = 'pizza' | 'taco' | 'hotdog' | 'burger' | 'pickles' | 'other'
export type Scene = {
  orders: Array<[string, Food[]]>
  lang?: 'hu' | 'en'
  caps?: boolean
  open?: boolean
  locked?: boolean
  /** pult + TV színtéma; alapból minimal (a pult alapértéke). A TV régi kinézete = lila. */
  theme?: 'minimal' | 'elenk' | 'lila'
  /** a régi gombkészlet (taco, hotdog, pickles, egyéb… a régi nevükkel) – a régi-új összevetéshez és a régi tesztekhez */
  legacy?: boolean
  /** több étel egy rendeléshez (alapból: a régi gombkészletnél igen, különben nem) */
  multi?: boolean
}

const base = '/api/venues/teszt'

/** Az alap ételgombok (= a 0004-es migráció alapértéke) */
export const DEFAULT_BUTTONS = [
  { id: 'pizza', icon: 'pizza', hu: 'PIZZA', en: 'PIZZA', key: 'P' },
  { id: 'burger', icon: 'burger', hu: 'GRILL PULT', en: 'GRILL COUNTER', key: 'G' },
  { id: 'none', icon: 'none', hu: 'NO ICON', en: 'NO ICON', key: 'N' },
] as const

/** A régi app ételei, a régi feliratokkal (a TV régi-új összevetéséhez) – 6 gomb, NO ICON nélkül */
export const LEGACY_BUTTONS = [
  { id: 'pizza', icon: 'pizza', hu: 'PIZZA', en: 'PIZZA', key: 'Z' },
  { id: 'burger', icon: 'burger', hu: 'GRILL PULT', en: 'GRILL COUNTER', key: 'G' },
  { id: 'taco', icon: 'taco', hu: 'TACO', en: 'TACO', key: 'T' },
  { id: 'hotdog', icon: 'hotdog', hu: 'HOTDOG', en: 'HOTDOG', key: 'H' },
  { id: 'pickles', icon: 'pickles', hu: 'PICKLES', en: 'PICKLES', key: 'P' },
  { id: 'other', icon: 'other', hu: 'EGYÉB', en: 'OTHER', key: 'O' },
] as const

/** Alap beállítások: minden teszt ebből indul (ne örököljön állapotot egy korábbi teszttől). */
export const DEFAULT_SETTINGS = {
  lang: 'hu',
  captions: true,
  fun: false,
  fx: { fire: true, pac: true, beer: true, chef: true, coon: true, shot: true, fall: true },
  autoClearMinutes: null,
  adminTheme: 'minimal',
  foodButtons: DEFAULT_BUTTONS,
  multiFood: false,
  waitTexts: null,
} as const

/** Amit a pult is állíthat (a pult API-ján); minden más csak a dashboardról – a tesztekben: venueDb(). */
const PULT_KEYS = ['lang', 'captions'] as const // 5. szakasz: a fun és az fx csak a dashboardról (itt: venueDb)
type Settings = { -readonly [K in keyof typeof DEFAULT_SETTINGS]?: unknown }
const pultPart = (s: Settings) => Object.fromEntries(Object.entries(s).filter(([k]) => (PULT_KEYS as readonly string[]).includes(k)))

// ---------- közvetlen írás a helyi D1 adatbázisba (csak tesztekhez) ----------
// A gombok, feliratok, téma… a pult API-ján már nem állíthatók (biztonsági előfeltétel), a dashboardon át pedig lassú
// lenne minden teszt előtt. Ezért a tesztek a helyi D1 SQLite fájlját írják közvetlenül (node:sqlite, pár ms).
const D1_DIR = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject'
let dbFile: string | undefined
const localDb = () => {
  dbFile ??= readdirSync(D1_DIR)
    .filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
    .map((f) => join(D1_DIR, f))
    .find((f) => {
      const db = new DatabaseSync(f, { readOnly: true })
      try {
        return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'venues'").get()
      } finally {
        db.close()
      }
    })
  if (!dbFile) throw new Error('Nincs helyi D1 adatbázis (npm run db:migrate:local)')
  const db = new DatabaseSync(dbFile, { timeout: 5_000 })
  return db
}

const COLUMNS: Record<string, string> = {
  autoClearMinutes: 'auto_clear_minutes',
  adminTheme: 'admin_theme',
  foodButtons: 'food_buttons',
  multiFood: 'multi_food',
  waitTexts: 'wait_texts',
  name: 'name',
  status: 'status',
  // 5. szakasz: a FUN mód és az effektek csak a dashboardról állíthatók – a tesztekben közvetlenül az adatbázisba
  fun: 'fun',
  fx: 'fx',
}
const toDb = (v: unknown) =>
  typeof v === 'boolean' ? (v ? 1 : 0) : v !== null && typeof v === 'object' ? JSON.stringify(v) : (v as string | number | null)

/** A dashboardról állítható mezők írása közvetlenül az adatbázisba (a TV-k / pultok a verzió miatt frissítenek). */
export function venueDb(patch: Settings & { name?: string; status?: 'active' | 'suspended' }, slug = 'teszt') {
  const entries = Object.entries(patch).filter(([k]) => COLUMNS[k])
  if (!entries.length) return
  const db = localDb()
  try {
    db.prepare(`UPDATE venues SET ${entries.map(([k]) => `${COLUMNS[k]} = ?`).join(', ')}, version = version + 1 WHERE slug = ?`).run(
      ...entries.map(([, v]) => toDb(v)),
      slug,
    )
    // új gomblista: a helyszín pultjain minden gomb ki van pipálva (mintha az admin mindet kipipálta volna),
    // így a pult felülete a teljes listát mutatja, mint a pultok előtt
    if (Array.isArray(patch.foodButtons)) {
      const ids = JSON.stringify((patch.foodButtons as ReadonlyArray<{ id: string }>).map((b) => b.id))
      db.prepare('UPDATE pults SET food_button_ids = ? WHERE venue_id = (SELECT id FROM venues WHERE slug = ?)').run(ids, slug)
    }
  } finally {
    db.close()
  }
}

// ---------- pult belépő (2. szakasz) ----------
// A pult csak a dashboardról nyitható meg (openPult → belépő süti). A tesztek többségének csak egy belépett pult kell,
// ezért a belépőt – mint a szerver – közvetlenül a helyi D1-be írjuk (pult_sessions: a token SHA-256 hash-e).
// A valódi dashboardos megnyitást a pult-open.spec.ts teszteli.

const safeCookiePart = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '_')
export type PultEntry = { readonly name: string; readonly value: string; readonly pultId: string; readonly cookie: string }

/** Belépő egy pulthoz (alapból a „Pult 1”-hez), mintha a dashboard „Megnyitás” gombjával kapta volna. */
export function pultEntry(
  slug = 'teszt',
  opts: { pult?: string; role?: 'admin' | 'staff' | 'superadmin'; userId?: string; userName?: string } = {},
): PultEntry {
  const db = localDb()
  try {
    const venue = db.prepare('SELECT id FROM venues WHERE slug = ?').get(slug) as { id: string } | undefined
    if (!venue) throw new Error(`Nincs ilyen helyszín: ${slug}`)
    const pult = (
      opts.pult
        ? db.prepare('SELECT id FROM pults WHERE venue_id = ? AND name = ?').get(venue.id, opts.pult)
        : db.prepare('SELECT id FROM pults WHERE venue_id = ? ORDER BY created_at, id LIMIT 1').get(venue.id)
    ) as { id: string } | undefined
    if (!pult) throw new Error(`Nincs pult: ${slug} / ${opts.pult ?? 'Pult 1'}`)
    const token = randomBytes(32).toString('hex')
    db.prepare(
      'INSERT INTO pult_sessions (id, venue_id, pult_id, user_id, user_name, role, opened, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    ).run(createHash('sha256').update(token).digest('hex'), venue.id, pult.id, opts.userId ?? 'e2e', opts.userName ?? 'E2E teszt', opts.role ?? 'admin', Date.now())
    const name = `pixq_p_${safeCookiePart(slug)}_${safeCookiePart(pult.id)}`
    return { name, value: token, pultId: pult.id, cookie: `${name}=${token}` }
  } finally {
    db.close()
  }
}

/**
 * Pult belépés az API-n: belépő + PIN (a válasz visszaküldi a sütit, így a kérés-kontextus megjegyzi).
 * role: ki „nyitotta meg” a pultot (3. szakasz: a munkatárs csak a saját pultja rendeléseit kezelheti).
 */
export function pultOpen(
  request: APIRequestContext,
  pin = '0000',
  slug = 'teszt',
  pult?: string,
  role: 'admin' | 'staff' | 'superadmin' = 'admin',
) {
  return request.post(`/api/venues/${slug}/open`, {
    headers: { cookie: pultEntry(slug, { pult, role, userId: `e2e-${role}` }).cookie },
    data: { pin },
  })
}

/** Egy további pult a helyi adatbázisban (név, PIN, látható gombok) – a több-pultos tesztekhez. */
export async function addPultDb(name: string, pin: string, buttonIds: ReadonlyArray<string>, slug = 'teszt') {
  const pinHash = await hashPin(pin)
  const db = localDb()
  try {
    const now = Date.now()
    db.prepare(
      `INSERT INTO pults (id, venue_id, name, pin_hash, food_button_ids, created_at, updated_at)
       SELECT ?, id, ?, ?, ?, ?, ? FROM venues WHERE slug = ?`,
    ).run(`e2e-${randomBytes(6).toString('hex')}`, name, pinHash, JSON.stringify(buttonIds), now, now, slug)
  } finally {
    db.close()
  }
}

/** Böngésző-kontextusnak belépő: a pult oldal így nem irányít a dashboardra, hanem a PIN-t kéri. */
export async function grantEntry(context: BrowserContext, baseURL: string, slug = 'teszt', pult?: string) {
  const e = pultEntry(slug, { pult })
  await context.addCookies([{ name: e.name, value: e.value, url: baseURL, httpOnly: true, sameSite: 'Strict' }])
  return e
}

/** A helyszín pultjai alaphelyzetbe: csak a „Pult 1” marad (az összes gombbal), és a pultlimit 2. */
export function resetPultsDb(slug = 'teszt') {
  const db = localDb()
  try {
    const venue = `(SELECT id FROM venues WHERE slug = '${slug.replace(/'/g, '')}')`
    const first = `(SELECT id FROM pults WHERE venue_id = ${venue} ORDER BY created_at, id LIMIT 1)`
    db.exec(`DELETE FROM pults WHERE venue_id = ${venue} AND id != ${first};
      UPDATE pults SET name = 'Pult 1', default_food_button_id = NULL,
        food_button_ids = (SELECT json_group_array(json_extract(b.value, '$.id')) FROM venues v, json_each(v.food_buttons) AS b WHERE v.id = ${venue})
      WHERE venue_id = ${venue};
      UPDATE venues SET max_pults = 2, version = version + 1 WHERE id = ${venue};`)
  } finally {
    db.close()
  }
}

/** Beállítások: a pult-részt a pult API-ján (mint egy valódi pult), a többit közvetlenül az adatbázisba. */
export async function applySettings(request: APIRequestContext, s: Settings) {
  const pult = pultPart(s)
  if (Object.keys(pult).length) {
    const res = await request.post(`${base}/settings`, { data: pult })
    expect(res.ok(), await res.text()).toBe(true)
  }
  venueDb(s)
}

/** A "teszt" helyszín alaphelyzetbe: alap beállítások, üres, zárva. A kapott kontextusban nem marad munkamenet. */
export async function resetVenue(request: APIRequestContext) {
  await pultOpen(request)
  await applySettings(request, DEFAULT_SETTINGS)
  await request.post(`${base}/close`)
}

/** A "teszt" helyszín pontosan a megadott állapotba kerül (a rendelések a megadott sorrendben). */
export async function setScene(request: APIRequestContext, scene: Scene) {
  if (scene.locked) {
    venueDb({ status: 'suspended' })
    return
  }
  const ok = async (p: Promise<{ ok: () => boolean; text: () => Promise<string> }>) => {
    const res = await p
    expect(res.ok(), await res.text()).toBe(true)
  }
  await ok(pultOpen(request))
  await ok(request.post(`${base}/clear`))
  await applySettings(request, {
    ...DEFAULT_SETTINGS,
    lang: scene.lang ?? 'hu',
    captions: scene.caps ?? true,
    adminTheme: scene.theme ?? 'minimal',
    foodButtons: scene.legacy ? LEGACY_BUTTONS : DEFAULT_BUTTONS,
    multiFood: scene.multi ?? !!scene.legacy,
  })
  for (const [number, foods] of scene.orders) await ok(request.post(`${base}/submit`, { data: { number, foods } }))
  if (scene.open === false) await ok(request.post(`${base}/close`))
}

export const unlock = () => venueDb({ status: 'active' })

/** A PIN próbálkozások törlése (minden helyi teszt cím). */
export function clearPinAttempts() {
  const db = localDb()
  try {
    db.prepare('DELETE FROM pin_attempts').run()
  } finally {
    db.close()
  }
}

// ---------- fejlesztői postafiók (7/c): helyben a levelek a dev_mail táblába kerülnek ----------

/** A címre küldött legutóbbi levél (megvárja, hogy megérkezzen), és a benne lévő első link. */
export async function lastMail(to: string, subjectPart: string) {
  for (let i = 0; i < 50; i++) {
    const db = localDb()
    try {
      const row = db
        .prepare('SELECT subject, text FROM dev_mail WHERE to_address = ? AND subject LIKE ? ORDER BY created_at DESC LIMIT 1')
        .get(to.toLowerCase(), `%${subjectPart}%`) as { subject: string; text: string } | undefined
      if (row) {
        const link = /https?:\/\/\S+/.exec(row.text)?.[0]
        if (!link) throw new Error(`Nincs link a levélben: ${row.subject}`)
        return { subject: row.subject, text: row.text, link }
      }
    } finally {
      db.close()
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`Nem jött levél ide: ${to} (${subjectPart})`)
}

/** Egy levél linkje a teszt szerver címére igazítva (a levélben a BETTER_AUTH_URL szerepel). */
export const localLink = (link: string, baseURL: string) => {
  const u = new URL(link)
  return new URL(u.pathname + u.search, baseURL).toString()
}

/** Egyedi teszt e-mail cím; a global-setup minden futás elején törli ezeket a fiókokat. */
export const e2eEmail = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e4)}@e2e.pixq.local`
