// Stub: the application source is private. The real module hashes counter PINs.
// It exists here only so that the suite type-checks and `playwright test --list` works.
export async function hashPin(_pin: string): Promise<string> {
  throw new Error('The application is private: this suite cannot run without it (see README).')
}
