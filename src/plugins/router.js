import { health } from '#/routes/health.js'
import { custodianRoutes } from '#/routes/v1/custodians.js'
import { dataAssetChangeRoutes } from '#/routes/v1/data-asset-changes.js'
import { dataAssetRelationshipRoutes } from '#/routes/v1/data-asset-relationships.js'
import { dataAssetSearchRoutes } from '#/routes/v1/data-asset-search.js'
import { dataAssetUpdateRoutes } from '#/routes/v1/data-asset-updates.js'
import { dataAssetRoutes } from '#/routes/v1/data-assets.js'
import { dataServiceRoutes } from '#/routes/v1/data-services.js'
import { deprecationRoutes } from '#/routes/v1/deprecations.js'
import { deliveryGroupRoutes } from '#/routes/v1/delivery-groups.js'
import { directoryUserRoutes } from '#/routes/v1/directory-users.js'
import { distributionRoutes } from '#/routes/v1/distributions.js'
import { governanceAssignmentRoutes } from '#/routes/v1/governance-assignments.js'
import { informationAssetRoutes } from '#/routes/v1/information-assets.js'
import { keywordRoutes } from '#/routes/v1/keywords.js'
import { signedInUser } from '#/routes/v1/me.js'
import { organisationRoutes } from '#/routes/v1/organisations.js'
import { peopleRoutes } from '#/routes/v1/people.js'
import { publicationCheckRoutes } from '#/routes/v1/publication-checks.js'
import { publicationRoutes } from '#/routes/v1/publications.js'
import { referenceDataRoutes } from '#/routes/v1/reference-data.js'
import { retirementRoutes } from '#/routes/v1/retirements.js'

export const router = {
  plugin: {
    name: 'router',
    register: (server, _options) => {
      server.route([
        health,
        signedInUser,
        ...referenceDataRoutes,
        ...dataAssetSearchRoutes,
        ...dataAssetRoutes,
        ...dataAssetUpdateRoutes,
        ...dataAssetRelationshipRoutes,
        ...distributionRoutes,
        ...governanceAssignmentRoutes,
        ...custodianRoutes,
        ...publicationCheckRoutes,
        ...publicationRoutes,
        ...deprecationRoutes,
        ...retirementRoutes,
        ...dataAssetChangeRoutes,
        ...organisationRoutes,
        ...deliveryGroupRoutes,
        ...peopleRoutes,
        ...directoryUserRoutes,
        ...keywordRoutes,
        ...informationAssetRoutes,
        ...dataServiceRoutes
      ])
    }
  }
}
