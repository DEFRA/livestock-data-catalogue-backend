import { roles } from '#/common/constants/roles.js'
import { auditPersonalDataProvided } from '#/common/helpers/logging/personal-data-provided.js'
import { searchWords } from '#/domain/people-searches.js'
import {
  SEARCH_REQUEST_DOCUMENT,
  searchTextOf
} from '#/json-api/search-request.js'
import { callDirectory } from '#/plugins/people-directory.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'

const DIRECTORY_USERS = 'directoryUsers'
const DIRECTORY_USER_SEARCHES = 'directoryUserSearches'

// A user found in Entra ID, with only their Object ID, name and email
// address. They have no address in the API, so no `links.self`
function directoryUserResource({ id, name, emailAddress }) {
  return {
    type: DIRECTORY_USERS,
    id,
    attributes: {
      name,
      ...(emailAddress && { emailAddressReference: emailAddress })
    }
  }
}

const searchRoute = {
  method: 'POST',
  path: '/v1/directory-users/searches',
  options: {
    auth: { access: { scope: [roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.peopleSearches),
    validate: { payload: SEARCH_REQUEST_DOCUMENT }
  },
  handler: async (request) => {
    const words = searchWords(
      searchTextOf(request.payload, DIRECTORY_USER_SEARCHES)
    )
    const users = await callDirectory(request, (directory, caller) =>
      directory.searchDirectory(caller, words)
    )

    auditPersonalDataProvided(request, {
      action: 'directory-searched',
      subject: DIRECTORY_USERS,
      ids: users.map(({ id }) => id)
    })

    return {
      data: users.map(directoryUserResource),
      meta: { total: users.length }
    }
  }
}

/**
 * The directory search (API, sections 6.3 and 7; S03): a catalogue
 * administrator searches Microsoft Entra ID by name, to find someone to
 * register. At most 25 users, each with their Object ID, name and email
 * address. The words are sent by POST, so they never appear in an address
 * (BD17), and nothing is saved. If Entra ID can't be used, 503
 * DIRECTORY_UNAVAILABLE.
 */
export const directoryUserRoutes = [searchRoute]
