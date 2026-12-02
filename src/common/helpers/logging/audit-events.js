import { audit } from '@defra/cdp-auditing'
import { getTraceId } from '@defra/hapi-tracing'

import { config } from '#/config.js'
import { wellFormedTraceId } from '#/common/helpers/logging/trace-id.js'

// Events for the Security Operations Centre, sent to CDP's audit stream with
// `@defra/cdp-auditing` (API, section 9). They're kept indefinitely in a
// write-once bucket we can't erase, so they hold IDs and codes only: never
// a name, an email address, text someone typed, a token or anything else
// from a request (P1). Every field is built here from the caller's
// constants and IDs: request data is never spread into an event, so it
// can't add or overwrite a field, such as `log.level`, which CDP uses to
// route audit events (threat model T46).

const TRACING_HEADER = config.get('tracing.header')

// The request's trace ID, if it's well formed. After a response is sent,
// @defra/hapi-tracing no longer holds it, so it's read from the header then
function traceIdOf(request) {
  return wellFormedTraceId(getTraceId() ?? request.headers?.[TRACING_HEADER])
}

function send(request, fields, message) {
  const traceId = traceIdOf(request)
  audit({ ...fields, ...(traceId && { trace: { id: traceId } }) }, message)
}

function userIdOf(request) {
  return request.auth?.credentials?.user?.id
}

/**
 * Sends a security event to the audit stream (Defra logging standard;
 * threat model SQ19): a refused token, role or object, a request that
 * failed validation, a revision conflict or a rate limit reached. It holds
 * the reason code and, once a token has been accepted, the user's Entra
 * Object ID (BQ25), nothing else.
 * @param {import('@hapi/hapi').Request} request
 * @param {object} securityEvent
 * @param {string[]} securityEvent.category such as `['web']`
 * @param {string} securityEvent.reason a code, such as `ERR_RATE_LIMIT_REACHED`
 * @param {string} securityEvent.message the caller's constant
 */
export function auditSecurityEvent(request, { category, reason, message }) {
  const userId = userIdOf(request)

  send(
    request,
    {
      event: { category, type: ['denied'], outcome: 'failure', reason },
      ...(userId && { user: { id: userId } })
    },
    message
  )
}

/**
 * Sends one event to the audit stream for a change saved to the catalogue
 * (API, section 9; CAT-NFR-025): what happened, to which record by ID, who
 * did it (their Entra Object ID), the role they acted in and, for a
 * material change to a data asset, the names of the members it changed.
 * The time is the event's own.
 * @param {import('@hapi/hapi').Request} request
 * @param {object} change
 * @param {string} change.action such as `organisation-created`
 * @param {string} change.message the caller's constant
 * @param {string} change.roleCode the role the user acted in, such as
 *   `CATALOGUE_ADMINISTRATOR`
 * @param {Record<string, object>} change.subject the record, by ID, such as
 *   `{ organisation: { id } }`
 * @param {string[]} [change.memberNames] the API names of the members a
 *   material change changed
 */
export function auditChangeSaved(
  request,
  { action, message, roleCode, subject, memberNames }
) {
  send(
    request,
    {
      // First, so the event's own fields always win
      ...subject,
      event: {
        category: ['database'],
        type: ['change'],
        action,
        outcome: 'success'
      },
      user: { id: userIdOf(request), roles: [roleCode] },
      ...(memberNames && { change: { memberNames: [...memberNames] } })
    },
    message
  )
}

/**
 * Sends one event to the audit stream when a response gave people's names
 * or email addresses: who received them (the user's Entra Object ID) and
 * which people, by ID, never the details (GOV.UK API standards: "log when
 * the data is provided and who you provide it to"; API, section 9).
 * @param {import('@hapi/hapi').Request} request
 * @param {object} provided
 * @param {string} provided.action such as `people-listed`
 * @param {string} provided.subject whose details, such as `people`
 * @param {string[]} provided.ids
 */
export function auditPersonalData(request, { action, subject, ids }) {
  send(
    request,
    {
      event: {
        category: ['web'],
        type: ['access'],
        action,
        outcome: 'success'
      },
      user: { id: userIdOf(request) },
      [subject]: { ids: [...ids] }
    },
    'Personal data provided'
  )
}
