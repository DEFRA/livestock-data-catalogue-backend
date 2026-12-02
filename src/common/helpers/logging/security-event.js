import { auditSecurityEvent } from '#/common/helpers/logging/audit-events.js'

const CATEGORY = Object.freeze(['web'])

/**
 * Logs a security event at `warn` (Defra logging standard): a refused role,
 * a request that failed validation, a rate limit reached. It holds the reason
 * code and, once a token has been accepted, the user's Entra Object ID (BQ25),
 * never their name or email address. The same event, with only the reason
 * and the user's Entra Object ID, also goes to the audit stream for the
 * Security Operations Centre (threat model SQ19).
 *
 * Every field is built here or by the caller's own code. Request data is
 * never spread into the log object, so a request can't add or overwrite a
 * field, such as `log.level`, which CDP uses to route audit events (T46).
 * @param {import('@hapi/hapi').Request} request
 * @param {{ reason: string, message: string, fields?: object }} securityEvent
 */
export function logSecurityEvent(request, { reason, message, fields }) {
  const logObject = {
    event: {
      category: [...CATEGORY],
      type: ['denied'],
      outcome: 'failure',
      reason
    }
  }

  const userId = request.auth.credentials?.user?.id
  if (userId) {
    logObject.user = { id: userId }
  }

  if (fields) {
    Object.assign(logObject, fields)
  }

  request.logger.warn(logObject, message)
  auditSecurityEvent(request, { category: [...CATEGORY], reason, message })
}
