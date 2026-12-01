import { health } from '#/routes/health.js'
import { deliveryGroupRoutes } from '#/routes/v1/delivery-groups.js'
import { signedInUser } from '#/routes/v1/me.js'
import { organisationRoutes } from '#/routes/v1/organisations.js'
import { referenceDataRoutes } from '#/routes/v1/reference-data.js'

export const router = {
  plugin: {
    name: 'router',
    register: (server, _options) => {
      server.route([
        health,
        signedInUser,
        ...referenceDataRoutes,
        ...organisationRoutes,
        ...deliveryGroupRoutes
      ])
    }
  }
}
