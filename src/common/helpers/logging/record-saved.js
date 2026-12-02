import { auditChangeSaved } from '#/common/helpers/logging/audit-events.js'

// The items a data asset holds that a change can name, each as its own
// field of the log line and audit event. A fixed list, so an item can
// never take the place of the record, the event, who saved it or the
// change (threat model T46)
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

// One item, or several when one change saved more than one, such as a
// change of Data Owner, which ends one assignment and adds another
function itemSubject(item) {
  if (item === undefined) {
    return {}
  }
  return Object.fromEntries([item].flat().map(itemEntry))
}

/**
 * @typedef {{ record: 'distribution' | 'dataAssetRelationship' | 'governanceAssignment' | 'endedGovernanceAssignment' | 'dataCustodian', id: string }} ItemSaved
 */

/**
 * Reports a record created or changed through the API, with only its
 * internal ID, such as `{ organisation: { id } }`.
 *
 * It logs one line at `info`: never the record's name or anything else
 * that was typed, and never who saved it, because BQ25 allows a user's
 * Entra Object ID in security events only. And it sends one event to the
 * audit stream for the Security Operations Centre, which also holds who
 * saved it (their Entra Object ID), the role they acted in and, for a
 * material change to a data asset, the names of the members it changed
 * (API, section 9).
 *
 * ECS allows only `access`, `change`, `info` and `error` as the type of a
 * `database` event, so the action, such as `organisation-created`, tells a
 * creation from a change. The record's name and the action are the
 * caller's constants, never request data.
 * @param {import('@hapi/hapi').Request} request
 * @param {{ record: string, action: string, message: string, roleCode: string }} saved
 *   what was saved, such as `organisation`, how, and the role the user
 *   acted in, such as `CATALOGUE_ADMINISTRATOR`
 * @param {string} id the record's internal ID, as text, or a data asset's
 *   identifier
 * @param {{ memberNames?: string[], item?: ItemSaved | ItemSaved[] }} [change]
 *   for a material change to a data asset, the API names of the members it
 *   changed; and for a change to the items a data asset holds, each item by
 *   its internal ID, such as `{ record: 'distribution', id }`
 */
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
