// Egy előre párosított teszt TV a "teszt" helyszínhez (7/b). A global-setup teszi az adatbázisba (csak a hash-ét).
//   - böngészős tesztek: a token a böngésző tárhelyében van (mint egy valódi TV-n) – playwright.config.ts storageState;
//     így a TV csak a saját szerverének küldi (egy minden kérésre rakott fejléc a Google Fonts-ot is elrontaná – CORS)
//   - API tesztek: a TV_HEADERS fejléc kézzel
// A párosítás folyamatát saját, token nélküli böngészőben teszteljük (dashboard.spec.ts).
import { createHash } from 'node:crypto'

export const TEST_TV_TOKEN = 'pixq-e2e-teszt-tv-token-nem-titkos-csak-helyi-teszt'
export const TEST_TV_HASH = createHash('sha256').update(TEST_TV_TOKEN).digest('hex')
export const TV_HEADERS = { 'x-pixq-device': TEST_TV_TOKEN }

/** Böngésző-állapot: a "teszt" helyszín TV-tokenje a localStorage-ben (src/display/pairing.ts kulcsa). */
export const tvStorage = (baseURL: string) => ({
  cookies: [],
  origins: [{ origin: new URL(baseURL).origin, localStorage: [{ name: 'pixq-device-teszt', value: TEST_TV_TOKEN }] }],
})
