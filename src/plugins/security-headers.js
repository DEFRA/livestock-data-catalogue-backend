// The API never serves a page, so nothing may load, run or frame its
// responses (A7). Hapi has no setting for this header.
const CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'"

/**
 * Adds the headers Hapi's `routes.security` settings can't: a
 * Content-Security-Policy on every response, errors included.
 */
export const securityHeaders = {
  plugin: {
    name: 'security-headers',
    register: (server) => {
      server.ext('onPreResponse', (request, h) => {
        const response = request.response

        if (response.isBoom) {
          response.output.headers['Content-Security-Policy'] =
            CONTENT_SECURITY_POLICY
        } else {
          response.header('content-security-policy', CONTENT_SECURITY_POLICY)
        }

        return h.continue
      })
    }
  }
}
