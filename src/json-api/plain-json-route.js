const JSON_API_PLUGIN = 'json-api'

export const plainJsonRoute = Object.freeze({
  [JSON_API_PLUGIN]: { plainJson: true }
})

export function answersPlainJson(route) {
  return route.settings.plugins[JSON_API_PLUGIN]?.plainJson === true
}
