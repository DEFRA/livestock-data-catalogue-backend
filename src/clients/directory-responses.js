import { DirectoryUnavailableError } from '#/clients/directory-failures.js'
import { readJsonUntilAborted } from '#/common/helpers/timeouts.js'

/**
 * A response's JSON body, read within its request's timeout and checked
 * against a schema, keeping only what the schema names. A body that takes
 * too long is a `timedOut` failure, and one that isn't JSON or doesn't
 * match is an `invalid` one, so nothing unchecked from Entra ID or Graph is
 * ever used.
 * @param {{ response: Response, signal: AbortSignal }} sent
 * @param {import('joi').Schema} schema
 * @param {{ timedOut: string, invalid: string }} failures reason codes from
 *   `directoryFailures`
 * @returns {Promise<any>}
 */
export async function readValidJson({ response, signal }, schema, failures) {
  let body
  try {
    body = await readJsonUntilAborted(response, signal)
  } catch (readError) {
    throw new DirectoryUnavailableError(
      signal.aborted ? failures.timedOut : failures.invalid,
      { cause: readError }
    )
  }

  const { value, error } = schema.validate(body, { stripUnknown: true })
  if (error) {
    throw new DirectoryUnavailableError(failures.invalid)
  }

  return value
}
