export function shownAttributes(record, attributeNames) {
  return Object.fromEntries(
    attributeNames
      .filter((name) => record[name] !== undefined)
      .map((name) => [name, record[name]])
  )
}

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
