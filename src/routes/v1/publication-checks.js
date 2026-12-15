import { publicationReadiness } from '#/domain/publication-states.js'
import { publicationChecksResource } from '#/json-api/publication-checks.js'
import {
  dataAssetResponse,
  managedDataAsset
} from '#/routes/v1/data-asset-access.js'
import { MANAGER_ROLES } from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'

const CHECKS_ADDRESS =
  '/v1/data-assets/{dataAssetIdentifier}/publication-checks'

async function readPublicationChecks(request, h) {
  const { today, dataAsset } = await managedDataAsset(request)

  return dataAssetResponse(h, dataAsset, {
    data: publicationChecksResource(
      dataAsset.identifier,
      publicationReadiness(dataAsset, { today })
    )
  })
}

const readRoute = {
  method: 'GET',
  path: CHECKS_ADDRESS,
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    validate: { params: ADDRESS_PARAMETERS }
  },
  handler: readPublicationChecks
}

export const publicationCheckRoutes = [readRoute]
