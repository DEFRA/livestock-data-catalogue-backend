import { audit } from '@defra/cdp-auditing'
import { getTraceId } from '@defra/hapi-tracing'

import { config } from '#/config.js'
import { wellFormedTraceId } from '#/common/helpers/logging/trace-id.js'

const TRACING_HEADER = config.get('tracing.header')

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

export function auditChangeSaved(
  request,
  { action, message, roleCode, subject, memberNames }
) {
  send(
    request,
    {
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
