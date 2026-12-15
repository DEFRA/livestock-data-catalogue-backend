const CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'"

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
