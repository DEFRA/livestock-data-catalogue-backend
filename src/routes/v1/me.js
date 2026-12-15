import { catalogueRolesOf, everyone } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import { findPersonIdByEntraObjectId } from '#/repositories/people.js'

const SIGNED_IN_USER_ADDRESS = '/v1/me'

export const signedInUser = {
  method: 'GET',
  path: SIGNED_IN_USER_ADDRESS,
  options: {
    auth: { access: { scope: everyone } }
  },
  handler: async (request) => {
    const { user, scope } = request.auth.credentials
    const personId = await findPersonIdByEntraObjectId(request.db, user.id)

    return {
      data: {
        type: 'signedInUsers',
        id: user.id,
        attributes: { roles: catalogueRolesOf(scope) },
        relationships: {
          person: {
            data: personId && { type: collectionNames.people, id: personId }
          }
        },
        links: { self: SIGNED_IN_USER_ADDRESS }
      }
    }
  }
}
