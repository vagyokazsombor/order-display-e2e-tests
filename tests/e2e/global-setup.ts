// A Playwright tesztek előtt fut (csak helyben): migrációk, tiszta "teszt" helyszín 0000-s PIN-nel,
// és négy dashboard tesztfiók (minden futáskor újra létrehozva):
//   teszt@pixq.local  – a "teszt" étterem adminja
//   staff@pixq.local  – a "teszt" étterem munkatársa (staff)
//   idegen@pixq.local – a "teszt-masik" étterem adminja (a "teszt"-hez nincs köze)
//   admin@pixq.local  – superadmin (minden éttermet lát)
//   tobb@pixq.local   – mindkét teszt étterem munkatársa (a „legutóbbi étterem” tesztjéhez)
import { execSync } from 'node:child_process'
import { TEST_TV_HASH } from './tv-token'

export const TEST_PASSWORD = 'teszt-jelszo-123'
export const USERS = {
  owner: 'teszt@pixq.local',
  staff: 'staff@pixq.local',
  stranger: 'idegen@pixq.local',
  admin: 'admin@pixq.local',
  multi: 'tobb@pixq.local',
} as const

export default function globalSetup() {
  const opts = { stdio: 'inherit', env: { ...process.env, CI: 'true' } } as const
  const run = (cmd: string) => execSync(cmd, opts)
  run('npx wrangler d1 migrations apply pixq-db --local')
  run('node scripts/seed.ts --local --slug teszt --name TESZT --pin 0000 --reset')
  run('node scripts/seed.ts --local --slug teszt-masik --name "MASIK TESZT" --pin 0000 --reset')
  const emails = Object.values(USERS).map((e) => `'${e}'`).join(',')
  run(`npx wrangler d1 execute pixq-db --local --command "DELETE FROM \\"user\\" WHERE email IN (${emails})"`)
  const user = (args: string) => run(`node scripts/user.ts --local create ${args} --password ${TEST_PASSWORD} --quiet`)
  user(`--email ${USERS.owner} --name "Teszt tulaj" --venue teszt`)
  user(`--email ${USERS.staff} --name "Teszt munkatárs" --venue teszt --role staff`)
  user(`--email ${USERS.stranger} --name "Idegen tulaj" --venue teszt-masik`)
  user(`--email ${USERS.admin} --name "Teszt admin" --superadmin`)
  user(`--email ${USERS.multi} --name "Több Étterem" --venue teszt --role staff`)
  run(`node scripts/user.ts --local add-member --email ${USERS.multi} --venue teszt-masik --role staff --quiet`)
  // 7. szakasz: a tesztétterem (teszt-etterem) 2 pulttal és 5 tesztfelhasználóval – idempotens, a mentett
  // belépésekkel (test-credentials.local.json); a több-pultos tesztek a seeded.ts fixture-ön át használják
  run('node scripts/seed-test.ts --local --quiet')
  // 7/c: a korábbi futások regisztrált teszt fiókjai, az általuk létrehozott éttermek és a fejlesztői postafiók
  run(
    'npx wrangler d1 execute pixq-db --local --command "' +
      "DELETE FROM venues WHERE created_by IN (SELECT id FROM user WHERE email LIKE '%@e2e.pixq.local'); " +
      'DELETE FROM organization WHERE id NOT IN (SELECT organization_id FROM venues WHERE organization_id IS NOT NULL); ' +
      "DELETE FROM user WHERE email LIKE '%@e2e.pixq.local'; DELETE FROM dev_mail;\"",
  )
  // PIN próbálkozások: tiszta lap (a helyi tesztek nagy része ugyanarról a "címről" jön)
  run('npx wrangler d1 execute pixq-db --local --command "DELETE FROM pin_attempts"')
  // TV-k: a teszt helyszínek minden TV-je törlődik, a "teszt"-hez egy párosított teszt TV kerül (lásd tv-token.ts)
  const now = Date.now()
  run(
    `npx wrangler d1 execute pixq-db --local --command "DELETE FROM devices WHERE venue_id IN (SELECT id FROM venues WHERE slug IN ('teszt','teszt-masik')); ` +
      `INSERT INTO devices (id, venue_id, name, token_hash, status, created_at, updated_at, paired_at) ` +
      `SELECT 'e2e-tv', id, 'Teszt TV', '${TEST_TV_HASH}', 'active', ${now}, ${now}, ${now} FROM venues WHERE slug = 'teszt'"`,
  )
}
