import { auditChangeSaved } from '#/common/helpers/logging/audit-events.js'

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
 * @param {{ memberNames?: string[], item?: Record<string, { id: string }> }} [change]
 *   for a material change to a data asset, the API names of the members it
 *   changed; and for a change to an item a data asset holds, the item by
 *   its internal ID, such as `{ distribution: { id } }`
 */
export function logRecordSaved(
  request,
  { record, action, message, roleCode },
  id,
  { memberNames, item } = {}
) {
  const subject = { [record]: { id }, ...item }

  request.logger.info(
    {
      event: {
        category: ['database'],
        type: ['change'],
        action,
        outcome: 'success'
      },
      ...subject
    },
    message
  )
  auditChangeSaved(request, { action, message, roleCode, subject, memberNames })
}
