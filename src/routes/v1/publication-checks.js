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

/**
 * A data asset's publication checks (API, section 6.1; S26; rules,
 * section 8), for its task list and its publish page: every outstanding
 * check on the stored data asset at once, each naming the member that
 * fixes it (A7), and the recommendations that don't stop publishing.
 * Only its managers read them; anyone else who can see it gets 403
 * FORBIDDEN, and anyone who can't, 404. Publish runs the same checks
 * again. The `ETag` is the data asset's revision.
 */
export const publicationCheckRoutes = [readRoute]
