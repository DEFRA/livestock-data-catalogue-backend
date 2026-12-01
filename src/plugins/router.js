import { health } from '#/routes/health.js'
import { signedInUser } from '#/routes/v1/me.js'

export const router = {
  plugin: {
    name: 'router',
    register: (server, _options) => {
      server.route([health, signedInUser])
    }
  }
}
