import { DirectoryUnavailableError } from '#/clients/directory-failures.js'
import { readJsonUntilAborted } from '#/common/helpers/timeouts.js'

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
