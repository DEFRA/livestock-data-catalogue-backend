import { audit } from '@defra/cdp-auditing'
import { getTraceId } from '@defra/hapi-tracing'

import { wellFormedTraceId } from '#/common/helpers/logging/trace-id.js'

/**
 * Records in the CDP audit stream that a response gave people's names or
 * email addresses: who received them (the user's Entra Object ID) and which
 * people, by ID, never the details (GOV.UK API standards: "log when the
 * data is provided and who you provide it to"; API, section 9). Nothing is
 * recorded when no one's details were given.
 *
 * It uses `@defra/cdp-auditing`'s own `audit` until the audit plugin, with
 * one shared log destination, comes in B8, which moves this event to it.
 * Every field is built here from the caller's constants and IDs: request
 * data is never spread into the event.
 * @param {import('@hapi/hapi').Request} request
 * @param {object} provided
 * @param {string} provided.action such as `people-listed`
 * @param {'people' | 'directoryUsers'} provided.subject whose details: registered
 *   people, by internal ID, or directory users, by Entra Object ID
 * @param {string[]} provided.ids
 */
export function auditPersonalDataProvided(request, { action, subject, ids }) {
  if (ids.length === 0) {
    return
  }

  const traceId = wellFormedTraceId(getTraceId())

  audit(
    {
      event: {
        category: ['web'],
        type: ['access'],
        action,
        outcome: 'success'
      },
      user: { id: request.auth.credentials.user.id },
      [subject]: { ids: [...ids] },
      ...(traceId && { trace: { id: traceId } })
    },
    'Personal data provided'
  )
}
