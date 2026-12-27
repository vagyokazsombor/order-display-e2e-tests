# Order Display – end-to-end tests

Playwright + TypeScript tests of a real-time order-number display for restaurants. Staff enter order numbers on a counter screen, guests see them on a TV, and owners manage everything on a dashboard.

**The application itself is private, so this suite cannot be run from this repository.** It is published to show how the product is tested. You can type-check it and list the tests:

```
npm install
npm run typecheck
npm run list
```

148 tests in 19 files. The product's interface is in Hungarian, and so are the test names and comments.

## What is covered

| Area | Files |
|---|---|
| Counter and TV staying in sync, with two counters open at once | `admin`, `display`, `pult-orders` |
| API: sessions, forged cookies, input validation, PIN lockout under 100 parallel attempts | `api` |
| Roles and isolation between restaurants (staff, admin, superadmin) | `dashboard`, `pult-open`, `pults` |
| Sign-in, sign-up with e-mail confirmation, invitations, password reset | `login`, `signup` |
| Network loss, reload while offline | `display` |
| Daylight saving time and clock format | `pult-info` |
| Visual checks and layout at several screen sizes | `admin-look`, `display-look`, `watermark` |

## How the suite is kept reliable

- Every run starts from a clean local database (`global-setup.ts`). The setup is skipped when a remote address is tested, so test data never reaches production.
- Test data is written straight to the local database where the UI would be slow. The real UI path has its own tests.
- Sign-in sessions are reused, so the tests do not hit the login rate limit.
- **A flaky test, and its cause:** the "last opened restaurant" test in `login.spec.ts` failed only under load. A background request from the previous page could finish late and overwrite the newer choice. The test now waits for that request to finish.

## What is missing

- The tests run locally, one at a time. There is no nightly or CI run yet.
- Reference images for the visual tests are not included.
- A pixel comparison with the previous version of the app was left out, because it needs that version's source.
- `src/domain/venues/pin.ts` is a stub that replaces a private module.

## Use of AI

The application and these tests were written with Claude Code.
