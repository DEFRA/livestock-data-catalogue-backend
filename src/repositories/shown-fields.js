export const SHOWN_SYSTEM_FIELDS = Object.freeze([
  'systemCreatedDateTime',
  'systemUpdatedDateTime',
  'systemRevisionNumber'
])

export function shownFieldsProjection(fieldNames) {
  return Object.freeze(Object.fromEntries(fieldNames.map((name) => [name, 1])))
}

export function onlyShownFields(document, projection) {
  return Object.fromEntries(
    Object.entries(document).filter(
      ([name]) => name === '_id' || Object.hasOwn(projection, name)
    )
  )
}
