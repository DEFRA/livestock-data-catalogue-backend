import { plainJsonRoute } from '#/json-api/plain-json-route.js'

export const health = {
  method: 'GET',
  path: '/health',
  options: {
    auth: false,
    plugins: plainJsonRoute
  },
  handler: (_request, h) => h.response({ message: 'success' })
}
