/**
 * A resource's attributes: only the named ones the record has, so a field
 * added to the record later is never shown by accident.
 * @param {Record<string, unknown>} record
 * @param {readonly string[]} attributeNames the attributes the resource shows
 * @returns {Record<string, unknown>}
 */
export function shownAttributes(record, attributeNames) {
  return Object.fromEntries(
    attributeNames
      .filter((name) => record[name] !== undefined)
      .map((name) => [name, record[name]])
  )
}

/**
 * A resource's `meta`: when its record was created and last changed, and
 * its revision, which is also its `ETag` (data model, section 3.10). Never
 * who created or changed it.
 * @param {{ systemCreatedDateTime: Date, systemUpdatedDateTime: Date, systemRevisionNumber: number }} record
 * @returns {{ systemCreatedDateTime: string, systemUpdatedDateTime: string, systemRevisionNumber: number }}
 */
export function systemMeta({
  systemCreatedDateTime,
  systemUpdatedDateTime,
  systemRevisionNumber
}) {
  return {
    systemCreatedDateTime: systemCreatedDateTime.toISOString(),
    systemUpdatedDateTime: systemUpdatedDateTime.toISOString(),
    systemRevisionNumber
  }
}
