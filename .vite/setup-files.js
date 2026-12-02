import { Writable } from 'node:stream'

import { setAuditDestination } from '@defra/cdp-auditing'
import { afterAll, beforeAll } from 'vitest'
import createFetchMock from 'vitest-fetch-mock'

// Audit events are written to standard output for CDP's audit stream. A
// test that checks them starts the service with ECS logs, so the audit
// plugin sends them to process.stdout (src/plugins/audit.js), where the
// test captures them. Without ECS logs, the library writes straight to
// file descriptor 1, which the test run would print. So, until a service
// in the test file says otherwise, each file's audit events go to this
// sink, which drops them: no test reads them there.
const droppedAuditEvents = new Writable({
  write(_chunk, _encoding, done) {
    done()
  }
})
setAuditDestination(droppedAuditEvents)

// With ECS logs, audit events go to process.stdout. A test that checks them
// spies on its `write`, which replaces this one while the spy lasts, so it
// sees every line. Any audit event written while no test is looking is
// dropped here, rather than printed; every other line is written as usual.
const AUDIT_LINE_START = '{"log.level":"audit"'
const writeToStdout = process.stdout.write.bind(process.stdout)
process.stdout.write = (chunk, ...rest) => {
  if (String(chunk).startsWith(AUDIT_LINE_START)) {
    const done = rest.find((argument) => typeof argument === 'function')
    done?.()
    return true
  }
  return writeToStdout(chunk, ...rest)
}

const fetchMock = createFetchMock(vi)

beforeAll(async () => {
  // Setup fetch mock
  fetchMock.enableMocks()
  global.fetch = fetchMock
  global.fetchMock = fetchMock
})

afterAll(async () => {
  fetchMock.disableMocks()
})
