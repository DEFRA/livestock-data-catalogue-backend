import { DirectoryUnavailableError } from '#/clients/directory-failures.js'
import {
  createGraphTokenSource,
  notConfiguredGraphTokens
} from '#/clients/entra-on-behalf-of.js'
import { createMicrosoftGraphClient } from '#/clients/microsoft-graph.js'
import { createPeopleDirectory } from '#/clients/people-directory.js'
import { createWebIdentityClientAssertion } from '#/clients/web-identity.js'
import { MICROSOFT_GRAPH_SCOPE } from '#/common/constants/microsoft-graph.js'
import { logDirectoryUnavailable } from '#/common/helpers/logging/directory-unavailable.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'

function graphTokens(entra, microsoftGraph) {
  return createGraphTokenSource({
    tokenEndpoint: `${entra.authorityUrl}/${entra.tenantId}/oauth2/v2.0/token`,
    clientId: entra.clientId,
    scope: MICROSOFT_GRAPH_SCOPE,
    timeoutMilliseconds: microsoftGraph.tokenTimeoutMilliseconds,
    clientAssertion: createWebIdentityClientAssertion({
      audience: microsoftGraph.federatedCredentialAudience,
      timeoutMilliseconds: microsoftGraph.tokenTimeoutMilliseconds
    })
  })
}

export function directoryCallerOf(request) {
  return {
    userId: request.auth.credentials.user.id,
    accessToken: request.auth.artifacts.accessToken
  }
}

export const peopleDirectory = {
  plugin: {
    name: 'people-directory',
    register: (server, { entra, microsoftGraph }) => {
      const configured = entra.tenantId !== '' && entra.clientId !== ''
      const tokens = configured
        ? graphTokens(entra, microsoftGraph)
        : notConfiguredGraphTokens()
      const graph = createMicrosoftGraphClient({
        baseUrl: microsoftGraph.baseUrl,
        timeoutMilliseconds: microsoftGraph.timeoutMilliseconds,
        ...tokens
      })

      if (!configured) {
        server.ext('onPreStart', () => {
          server.logger.warn(
            'Microsoft Entra ID is not configured (ENTRA_TENANT_ID, ENTRA_CLIENT_ID): people routes that need Microsoft Graph will return 503 DIRECTORY_UNAVAILABLE'
          )
        })
      }

      server.decorate(
        'request',
        'peopleDirectory',
        createPeopleDirectory({
          graph,
          cacheSeconds: microsoftGraph.peopleCacheSeconds
        })
      )
    }
  }
}

export async function callDirectory(request, call) {
  try {
    return await call(request.peopleDirectory, directoryCallerOf(request))
  } catch (error) {
    if (!(error instanceof DirectoryUnavailableError)) {
      throw error
    }
    logDirectoryUnavailable(request, error)
    throw jsonApiError([errorObject('DIRECTORY_UNAVAILABLE')])
  }
}

export async function describePeople(request, entraObjectIds) {
  const { details, failure } = await request.peopleDirectory.describePeople(
    directoryCallerOf(request),
    entraObjectIds
  )

  if (failure) {
    logDirectoryUnavailable(request, failure)
  }

  return details
}
