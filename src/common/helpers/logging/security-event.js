import { auditSecurityEvent } from '#/common/helpers/logging/audit-events.js'

const CATEGORY = Object.freeze(['web'])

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
