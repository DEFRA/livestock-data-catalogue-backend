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

export const directoryUserRoutes = [searchRoute]
