import { Writable } from 'node:stream'

import { setAuditDestination } from '@defra/cdp-auditing'
import { afterAll, beforeAll } from 'vitest'
import createFetchMock from 'vitest-fetch-mock'

const droppedAuditEvents = new Writable({
  write(_chunk, _encoding, done) {
    done()
  }
})
setAuditDestination(droppedAuditEvents)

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
  fetchMock.enableMocks()
  global.fetch = fetchMock
  global.fetchMock = fetchMock
})

afterAll(async () => {
  fetchMock.disableMocks()
})
