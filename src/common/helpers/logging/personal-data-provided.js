import { auditPersonalData } from '#/common/helpers/logging/audit-events.js'

/**
 * Records in the CDP audit stream that a response gave people's names or
 * email addresses: who received them (the user's Entra Object ID) and which
 * people, by ID, never the details (GOV.UK API standards: "log when the
 * data is provided and who you provide it to"; API, section 9). Nothing is
 * recorded when no one's details were given.
 *
 * It goes through the audit plugin's destination, shared with the
 * application and request logs (`src/plugins/audit.js`).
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

  auditPersonalData(request, { action, subject, ids })
}
