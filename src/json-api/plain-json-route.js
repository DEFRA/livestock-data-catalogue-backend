const JSON_API_PLUGIN = 'json-api'

/**
 * Route `plugins` settings for a route that answers plain JSON, not JSON:API.
 * Only `GET /health` may, for CDP's health check: the start-up checks refuse
 * any other.
 */
export const plainJsonRoute = Object.freeze({
  [JSON_API_PLUGIN]: { plainJson: true }
})

/**
 * Whether a route answers plain JSON.
 * @param {{ settings: { plugins: object } }} route a route, or `request.route`
 */
export function answersPlainJson(route) {
  return route.settings.plugins[JSON_API_PLUGIN]?.plainJson === true
}
