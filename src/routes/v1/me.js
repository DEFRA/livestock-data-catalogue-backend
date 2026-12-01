import { catalogueRolesOf, everyone } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import { findPersonIdByEntraObjectId } from '#/repositories/people.js'

const SIGNED_IN_USER_ADDRESS = '/v1/me'

/**
 * `GET /v1/me`: who the signed-in user is and their catalogue roles, read
 * from their access token (BD16). With two App Registrations, the UI's
 * sign-in token has no roles, so the UI asks here to decide what to show.
 * Every route still checks the roles itself. It also links to their
 * registered person, found by their Entra Object ID, or `null` if they
 * aren't registered, so the UI can tell a data steward to ask a catalogue
 * administrator to register them (BQ11). Nothing is read from Microsoft
 * Entra ID, so it never gives a name.
 */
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
