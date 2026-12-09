// How the local seed tells the person running it what happened: a line of
// British English for each message, on standard output, or on standard
// error for anything that went wrong, and an exit code.

/** The seed's exit codes: 0 when it seeded, 1 when it didn't. */
export const exitCodes = Object.freeze({ seeded: 0, notSeeded: 1 })

function writeLine(stream, message) {
  stream.write(`${message}\n`)
}

// The service's set-up logs a message, sometimes after fields for its own
// logs: the seed prints only the message
function messageOf(parts) {
  return parts.findLast((part) => typeof part === 'string')
}

/**
 * Where the seed writes: lines for the person running it, and a logger
 * the service's database set-up can use.
 * @param {{ stdout: { write: Function }, stderr: { write: Function } }} streams
 * @returns {{ info: Function, warn: Function, error: Function }}
 */
export function seedOutput({ stdout, stderr }) {
  return {
    info: (...parts) => writeLine(stdout, messageOf(parts)),
    warn: (...parts) => writeLine(stderr, messageOf(parts)),
    error: (...parts) => writeLine(stderr, messageOf(parts))
  }
}
