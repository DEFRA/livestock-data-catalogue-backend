import { auditChangeSaved } from '#/common/helpers/logging/audit-events.js'

const ITEM_RECORDS = Object.freeze([
  'distribution',
  'dataAssetRelationship',
  'governanceAssignment',
  'endedGovernanceAssignment',
  'dataCustodian'
])

function itemEntry({ record, id }) {
  if (!ITEM_RECORDS.includes(record)) {
    throw new TypeError(
      `An item is one of ${ITEM_RECORDS.join(', ')}, named by its ID`
    )
  }
  return [record, { id }]
}

function itemSubject(item) {
  if (item === undefined) {
    return {}
  }
  return Object.fromEntries([item].flat().map(itemEntry))
}

export function logRecordSaved(
  request,
  { record, action, message, roleCode },
  id,
  { memberNames, item } = {}
) {
  const subject = { ...itemSubject(item), [record]: { id } }

  request.logger.info(
    {
      ...subject,
      event: {
        category: ['database'],
        type: ['change'],
        action,
        outcome: 'success'
      }
    },
    message
  )
  auditChangeSaved(request, { action, message, roleCode, subject, memberNames })
}
