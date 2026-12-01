import { plainJsonRoute } from '#/plugins/json-api.js'

export const health = {
  method: 'GET',
  path: '/health',
  options: {
    // CDP's container health check calls this without a token
    auth: false,
    // CDP's health check expects plain JSON, not JSON:API
    plugins: plainJsonRoute
  },
  handler: (_request, h) => h.response({ message: 'success' })
}
