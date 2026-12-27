// A rendelések HTTP API-ja a valódi (helyi) D1 adatbázison. Csak helyben fut, mert adatot ír.
import { expect, test, type APIRequestContext } from '@playwright/test'
import { LEGACY_BUTTONS, clearPinAttempts, pultEntry, pultOpen, resetVenue, venueDb } from './helpers'
import { TV_HEADERS } from './tv-token'

test.skip(!!process.env.BASE_URL, 'Az API teszt adatot ír – az éles címen nem futtatjuk')
test.describe.configure({ mode: 'serial' })

// alaphelyzet (zárva, alap beállítások) egy külön kontextusból – a tesztek sütik nélkül indulnak
test.beforeAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL })
  await resetVenue(api)
  // a régi ételek (taco, hotdog…) gombként, több étel egy rendeléshez – a régi API tesztekhez
  venueDb({ foodButtons: LEGACY_BUTTONS, multiFood: true })
  await api.dispose()
})

const base = '/api/venues/teszt'
const post = (request: APIRequestContext, action: string, data?: unknown) =>
  request.post(`${base}/${action}`, data === undefined ? {} : { data })
const snapshot = async (request: APIRequestContext, since?: string) => {
  const res = await request.get(`${base}/snapshot${since ? `?since=${since}` : ''}`, { headers: TV_HEADERS })
  expect(res.status()).toBe(200)
  return (await res.json()).data
}
const numbers = (snap: { orders: Array<{ number: string }> }) => snap.orders.map((o) => o.number)

test('zárva: a TV zárt állapotot lát; munkamenet nélkül semmilyen írás nem megy', async ({ request }) => {
  const snap = await snapshot(request)
  expect(snap.venue).toMatchObject({ slug: 'teszt', isOpen: false, status: 'active' })
  expect(snap.venue).not.toHaveProperty('pinHash')
  for (const [action, body] of [
    ['submit', { number: '47', foods: ['taco'] }],
    ['pickup', { orderId: 'x' }],
    ['restore', { orderIds: ['x'] }],
    ['clear', undefined],
    ['close', undefined],
    ['settings', { lang: 'en' }],
  ] as const) {
    const res = await post(request, action, body)
    expect(res.status(), action).toBe(401)
    expect((await res.json()).error).toMatchObject({ _tag: 'UnauthorizedError', reason: 'no_session' })
  }
  expect((await (await request.get(`${base}/session`)).json()).data).toEqual({ entry: false, valid: false, pult: null })
})

test('PIN: 100 párhuzamos hibás próba egy címről → 4 "hibás PIN" és 96 tiltás; a személyzet másik címről közben is nyit', async ({
  playwright,
  baseURL,
}) => {
  clearPinAttempts()
  // a támadónak is van belépője (pl. egy ellopott laptop): a PIN-korlát ekkor is véd
  const attacker = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { 'cf-connecting-ip': '203.0.113.66', cookie: pultEntry().cookie },
  })
  const responses = await Promise.all(
    Array.from({ length: 100 }, () => attacker.post(`${base}/open`, { data: { pin: '9999' } })),
  )
  const reasons = await Promise.all(responses.map(async (r) => (await r.json()).error?.reason as string))
  const count = (x: string) => reasons.filter((r) => r === x).length
  // atomi számláló: pontosan 5 próba foglalt helyet (4 hibás + az 5. már tiltást ad), a többi el sem jutott a PIN-ig
  expect({ wrong: count('wrong_pin'), locked: count('locked') }).toEqual({ wrong: 4, locked: 96 })
  expect(responses.every((r) => r.status() === 401)).toBe(true)
  // a tiltás alatt a helyes PIN sem nyit erről a címről
  const blocked = await attacker.post(`${base}/open`, { data: { pin: '0000' } })
  expect((await blocked.json()).error).toMatchObject({ reason: 'locked' })
  expect((await blocked.json()).error.retryAfterMs).toBeGreaterThan(50_000) // 1 perc
  await attacker.dispose()

  // a személyzet (másik cím) nincs kizárva
  const staff = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { 'cf-connecting-ip': '198.51.100.10' } })
  expect((await pultOpen(staff)).ok()).toBe(true)
  await staff.post(`${base}/close`)
  await staff.dispose()
  clearPinAttempts()
})

test('nyitás: belépő nélkül a helyes PIN is 401; belépővel hibás PIN 401, helyes PIN megnyitja', async ({ request }) => {
  // belépő nélkül (nem a dashboardról nyitották meg) a helyes PIN sem nyit
  const noEntry = await post(request, 'open', { pin: '0000' })
  expect(noEntry.status()).toBe(401)
  expect((await noEntry.json()).error).toMatchObject({ _tag: 'UnauthorizedError', reason: 'no_entry' })

  const entry = pultEntry()
  const bad = await request.post(`${base}/open`, { headers: { cookie: entry.cookie }, data: { pin: '1111' } })
  expect(bad.status()).toBe(401)
  expect((await bad.json()).error).toMatchObject({ _tag: 'UnauthorizedError', reason: 'wrong_pin' })
  expect(bad.headers()['set-cookie']).toBeUndefined()

  const ok = await request.post(`${base}/open`, { headers: { cookie: entry.cookie }, data: { pin: '0000' } })
  expect(ok.status()).toBe(200)
  expect((await ok.json()).data.isOpen).toBe(true)
  const cookie = ok.headers()['set-cookie'] ?? ''
  expect(cookie.startsWith(`${entry.name}=${entry.value}`)).toBe(true)
  expect(cookie).toMatch(/HttpOnly/)
  expect(cookie).toMatch(/Secure/)
  expect(cookie).toMatch(/SameSite=Strict/)
  expect((await (await request.get(`${base}/session`)).json()).data).toEqual({ entry: true, valid: true, pult: { id: entry.pultId, name: 'Pult 1' } })
})

test('hamisított vagy idegen süti: 401', async ({ playwright, baseURL }) => {
  const forged = await playwright.request.newContext({
    baseURL,
    // kitalált (de formailag helyes) token, és a régi (1. szakasz előtti) aláírt süti
    extraHTTPHeaders: { cookie: `pixq_p_teszt_x=${'ab'.repeat(32)}; pixq_teszt=eyJ2IjoieCIsImV4cCI6OTk5OTk5OTk5OTk5OX0.deadbeef` },
  })
  const res = await forged.post(`${base}/clear`)
  expect(res.status()).toBe(401)
  await forged.dispose()
})

test('egyik étterem pult sütije a másiknál semmit nem ér (átnevezve sem)', async ({ playwright, baseURL }) => {
  const teszt = await playwright.request.newContext({ baseURL })
  const opened = await pultOpen(teszt)
  expect(opened.ok()).toBe(true)
  const token = /^pixq_p_teszt_[^=]+=([0-9a-f]{64})/.exec(opened.headers()['set-cookie'] ?? '')?.[1]
  expect(token).toBeTruthy()

  // ugyanazzal a sütitárral a másik étterem írásai: nincs munkamenet
  expect((await teszt.post('/api/venues/teszt-masik/clear')).status()).toBe(401)
  // a "teszt" belépője a "teszt-masik" nevén: a szerveren a token a "teszt"-hez tartozik
  const stolen = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { cookie: `pixq_p_teszt_masik_x=${token}` } })
  for (const action of ['clear', 'close', 'settings'])
    expect((await stolen.post(`/api/venues/teszt-masik/${action}`, { data: { fun: true } })).status()).toBe(401)
  expect((await stolen.post('/api/venues/teszt-masik/submit', { data: { number: '5', foods: [] } })).status()).toBe(401)
  await stolen.dispose()

  // a saját étterménél viszont működik; utána vissza zárt állapotba
  expect((await teszt.post(`${base}/close`)).ok()).toBe(true)
  await teszt.dispose()
})

test('TV adat csak párosítva (vagy pult munkamenettel): kód nélkül 401, várakozó TV 401, a pult megkapja', async ({ playwright, baseURL }) => {
  // fejléc nélkül (nem a párosított teszt TV)
  const fresh = await playwright.request.newContext({ baseURL })
  const none = await fresh.get(`${base}/snapshot`)
  expect(none.status()).toBe(401)
  expect((await none.json()).error.reason).toBe('device_required')

  const ticket = (await (await fresh.post(`${base}/pair-request`)).json()).data
  expect(ticket.code).toMatch(/^[0-9]{6}$/)
  const pending = await fresh.get(`${base}/snapshot`, { headers: { 'x-pixq-device': ticket.token } })
  expect(pending.status()).toBe(401)
  expect((await pending.json()).error.reason).toBe('device_pending')
  // kitalált token: ismeretlen
  const fake = await fresh.get(`${base}/snapshot`, { headers: { 'x-pixq-device': 'kitalalt' } })
  expect((await fake.json()).error.reason).toBe('device_unknown')
  // a "teszt" TV tokenje a másik étteremnél nem ér semmit
  const other = await fresh.get('/api/venues/teszt-masik/snapshot', { headers: { 'x-pixq-device': ticket.token } })
  expect((await other.json()).error.reason).toBe('device_unknown')

  // pult PIN-nel: a munkamenettel kap adatot, TV nélkül is
  expect((await pultOpen(fresh)).ok()).toBe(true)
  expect((await fresh.get(`${base}/snapshot`)).status()).toBe(200)
  await fresh.post(`${base}/close`)
  await fresh.dispose()
})

// a belépés utáni tesztek: mindegyik előtt PIN-nel belép (minden teszt saját, üres sütitárral indul)
test.describe('pult munkamenettel', () => {
  test.beforeEach(async ({ request }) => {
    expect((await pultOpen(request)).ok()).toBe(true)
  })

  test('kiírás → TV-n látszik; ugyanaz a szám újra → átadás; visszavonás', async ({ request }) => {
    const created = await (await post(request, 'submit', { number: '47', foods: ['taco', 'burger'] })).json()
    expect(created.data.kind).toBe('created')
    await post(request, 'submit', { number: '12', foods: [] })
    expect(numbers(await snapshot(request))).toEqual(['47', '12'])

    const picked = await (await post(request, 'submit', { number: '47', foods: [] })).json()
    expect(picked.data.kind).toBe('picked_up')
    expect(numbers(await snapshot(request))).toEqual(['12'])

    const undo = await (await post(request, 'restore', { orderIds: [picked.data.order.id] })).json()
    expect(undo.data.restored).toHaveLength(1)
    expect(numbers(await snapshot(request))).toEqual(['47', '12'])
  })

  test('Átadva gomb, majd ugyanaz újra: 409', async ({ request }) => {
    const snap = await snapshot(request)
    const id = snap.orders.find((o: { number: string }) => o.number === '12').id
    expect((await post(request, 'pickup', { orderId: id })).status()).toBe(200)
    const again = await post(request, 'pickup', { orderId: id })
    expect(again.status()).toBe(409)
    expect((await again.json()).error._tag).toBe('InvalidStateTransitionError')
  })

  test('polling: változatlan verziónál csak "unchanged" jön', async ({ request }) => {
    const snap = await snapshot(request)
    expect(await snapshot(request, snap.version)).toEqual({ unchanged: true, version: snap.version })
    await post(request, 'submit', { number: '5', foods: ['hotdog'] })
    const next = await snapshot(request, snap.version)
    expect(next.unchanged).toBe(false)
    expect(numbers(next)).toContain('5')
  })

  test('beállítások: a nyelv és a feliratok helyszínszinten változnak (a FUN mód már nem a pultról – 5. szakasz)', async ({ request }) => {
    const res = await (await post(request, 'settings', { lang: 'en', captions: false })).json()
    expect(res.data).toMatchObject({ lang: 'en', captions: false })
    expect((await snapshot(request)).venue).toMatchObject({ lang: 'en', captions: false })
    await post(request, 'settings', { captions: true })
  })

  test('hibás bemenet: 400 ValidationError', async ({ request }) => {
    for (const body of [{ number: '007', foods: [] }, { number: '555', foods: ['sushi'] }, { foods: [] }]) {
      const res = await post(request, 'submit', body)
      expect(res.status()).toBe(400)
      expect((await res.json()).error._tag).toBe('ValidationError')
    }
    const notJson = await request.post(`${base}/submit`, { data: 'nem json', headers: { 'content-type': 'text/plain' } })
    expect(notJson.status()).toBe(400)
  })

  test('ételgombok: csak a saját gombok; "egy étel" módban két étel 400', async ({ request }) => {
    const unknown = await post(request, 'submit', { number: '61', foods: ['ramen'] })
    expect(unknown.status()).toBe(400)
    expect((await unknown.json()).error.message).toContain('Ismeretlen étel')

    venueDb({ multiFood: false })
    const two = await post(request, 'submit', { number: '62', foods: ['pizza', 'burger'] })
    expect(two.status()).toBe(400)
    expect((await post(request, 'submit', { number: '62', foods: ['pizza'] })).ok()).toBe(true)
    venueDb({ multiFood: true })
  })

  test('a pult (PIN-nel) nem módosíthatja a gombokat, a feliratokat, a témát, a nevet: 400, és semmi nem változik', async ({ request }) => {
    const before = (await snapshot(request)).venue
    for (const body of [
      { foodButtons: [{ id: 'x', icon: 'pizza', hu: 'BETÖRŐ', en: '', key: 'X' }] },
      { waitTexts: [{ hu: 'FELTÖRVE', en: '' }] },
      { adminTheme: 'lila' },
      { name: 'Ellopott név' },
      { autoClearMinutes: 1 },
      { multiFood: false },
      { fun: true }, // 5. szakasz: a FUN mód és az effektek csak a dashboardról (Megjelenés oldal)
      { fx: { fire: false, pac: true, beer: true, chef: true, coon: true, shot: true, fall: true } },
      { lang: 'en', adminTheme: 'elenk' }, // vegyesen sem: semmi nem változik
    ]) {
      const res = await post(request, 'settings', body)
      expect(res.status(), JSON.stringify(body)).toBe(400)
      const err = (await res.json()).error
      expect(err._tag).toBe('ValidationError')
      expect(err.message).toContain('csak a dashboardon')
    }
    const after = (await snapshot(request)).venue
    for (const k of ['foodButtons', 'waitTexts', 'adminTheme', 'name', 'autoClearMinutes', 'multiFood', 'lang', 'fun', 'fx'])
      expect(after[k], k).toEqual(before[k])
    // amit a pult felülete állít (nyelv, feliratok), az továbbra is megy
    expect((await post(request, 'settings', { captions: false })).ok()).toBe(true)
    await post(request, 'settings', { captions: true })
  })

  test('Mind törlése, majd nap zárása', async ({ request }) => {
    const cleared = await (await post(request, 'clear')).json()
    expect(cleared.data.cancelled.length).toBeGreaterThan(0)
    expect(numbers(await snapshot(request))).toEqual([])

    await post(request, 'submit', { number: '99', foods: [] })
    const closed = await (await post(request, 'close')).json()
    expect(closed.data.cancelled).toBe(1)
    const snap = await snapshot(request)
    expect(snap.venue.isOpen).toBe(false)
    expect(snap.orders).toEqual([])
  })

  test('ismeretlen helyszín 404, érvénytelen slug 400', async ({ request }) => {
    expect((await request.get('/api/venues/nincs-ilyen/snapshot')).status()).toBe(404)
    expect((await request.get('/api/venues/ROSSZ_SLUG/snapshot')).status()).toBe(400)
  })
})
