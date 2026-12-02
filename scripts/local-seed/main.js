import { environmentRefusal } from './guard.js'
import { exitCodes } from './output.js'

/**
 * `npm run seed:local`: refuses at once unless ENVIRONMENT is local, before
 * anything else is loaded, then seeds the local catalogue. The service's
 * settings are only read after this check: they refuse to load without
 * ENVIRONMENT (BD18).
 * @param {object} [running]
 * @param {{ write: Function }} [running.stdout]
 * @param {{ write: Function }} [running.stderr]
 * @returns {Promise<number>} the exit code: 0 when it seeded
 */
export async function main({
  stdout = process.stdout,
  stderr = process.stderr
} = {}) {
  const refusal = environmentRefusal(process.env.ENVIRONMENT)
  if (refusal) {
    stderr.write(`${refusal}\n`)
    return exitCodes.notSeeded
  }

  const { runLocalSeed } = await import('./run.js')
  return runLocalSeed({ stdout, stderr })
}
