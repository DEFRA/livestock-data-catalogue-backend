import { catalogueRolesOf, everyone } from '#/common/constants/roles.js'

const SIGNED_IN_USER_ADDRESS = '/v1/me'

/**
 * `GET /v1/me`: who the signed-in user is and their catalogue roles, read
 * from their access token (BD16). With two App Registrations, the UI's
 * sign-in token has no roles, so the UI asks here to decide what to show.
 * Every route still checks the roles itself. B7 adds the registered person.
 */
export const signedInUser = {
  method: 'GET',
  path: SIGNED_IN_USER_ADDRESS,
  options: {
    auth: { access: { scope: everyone } }
  },
  handler: (request) => {
    const { user, scope } = request.auth.credentials

    return {
      data: {
        type: 'signedInUsers',
        id: user.id,
        attributes: { roles: catalogueRolesOf(scope) },
        links: { self: SIGNED_IN_USER_ADDRESS }
      }
    }
  }
}
