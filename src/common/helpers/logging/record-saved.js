/**
 * Logs one line at `info` when a record is created or changed, with only
 * its internal ID, such as `{ organisation: { id } }`: never its name or
 * anything else that was typed, and never who saved it. Who saved it is in
 * the record: BQ25 allows a user's Entra Object ID in security events only.
 * The audit event for the Security Operations Centre comes with the audit
 * plugin (B8).
 *
 * ECS allows only `access`, `change`, `info` and `error` as the type of a
 * `database` event, so the action, such as `organisation-created`, tells a
 * creation from a change. The record's name and the action are the
 * caller's constants, never request data.
 * @param {import('@hapi/hapi').Request} request
 * @param {{ record: string, action: string, message: string }} saved
 *   what was saved, such as `organisation`, and how
 * @param {string} id the record's internal ID, as text
 */
export function logRecordSaved(request, { record, action, message }, id) {
  request.logger.info(
    {
      event: {
        category: ['database'],
        type: ['change'],
        action,
        outcome: 'success'
      },
      [record]: { id }
    },
    message
  )
}
