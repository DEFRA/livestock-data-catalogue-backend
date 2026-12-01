// The system attributes the API shows in a resource's `meta`. Who created
// or last changed a record is saved with it, but never shown
export const SHOWN_SYSTEM_FIELDS = Object.freeze([
  'systemCreatedDateTime',
  'systemUpdatedDateTime',
  'systemRevisionNumber'
])

/**
 * The MongoDB projection that reads only these fields, and `_id`.
 * @param {readonly string[]} fieldNames
 * @returns {Readonly<Record<string, 1>>}
 */
export function shownFieldsProjection(fieldNames) {
  return Object.freeze(Object.fromEntries(fieldNames.map((name) => [name, 1])))
}

/**
 * Only the fields a projection reads, and `_id`, never what's left over, so
 * a field added to the record later, or who created or changed it, is never
 * shown by accident.
 * @param {Record<string, unknown>} document
 * @param {Readonly<Record<string, 1>>} projection from `shownFieldsProjection`
 * @returns {Record<string, unknown>}
 */
export function onlyShownFields(document, projection) {
  return Object.fromEntries(
    Object.entries(document).filter(
      ([name]) => name === '_id' || Object.hasOwn(projection, name)
    )
  )
}
