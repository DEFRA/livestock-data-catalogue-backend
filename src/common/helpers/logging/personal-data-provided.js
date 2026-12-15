import { auditPersonalData } from '#/common/helpers/logging/audit-events.js'

export function auditPersonalDataProvided(request, { action, subject, ids }) {
  if (ids.length === 0) {
    return
  }

  auditPersonalData(request, { action, subject, ids })
}
