import {
  createGraphTokenSource,
  notConfiguredGraphTokens
} from '#/clients/entra-on-behalf-of.js'
import { createMicrosoftGraphClient } from '#/clients/microsoft-graph.js'
import { createPeopleDirectory } from '#/clients/people-directory.js'
import { createWebIdentityClientAssertion } from '#/clients/web-identity.js'
import { MICROSOFT_GRAPH_SCOPE } from '#/common/constants/microsoft-graph.js'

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

/**
 * Who a directory call is for: the signed-in user's validated Entra Object
 * ID and their access token, which the on-behalf-of exchange needs. Only
 * use it in a route that requires a token.
 * @param {import('@hapi/hapi').Request} request
 * @returns {{ userId: string, accessToken: string }}
 */
export function directoryCallerOf(request) {
  return {
    userId: request.auth.credentials.user.id,
    accessToken: request.auth.artifacts.accessToken
  }
}

/**
 * Adds `request.peopleDirectory`, which reads people's names and email
 * addresses from Microsoft Entra ID through Microsoft Graph, with each
 * signed-in user's own delegated token (BD8, ADR 0005). Without the Entra
 * ID tenant and client IDs, such as locally, the service still starts, but
 * every directory call fails closed: registering a person and the name
 * searches get 503 DIRECTORY_UNAVAILABLE, and people are shown without
 * names.
 */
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
