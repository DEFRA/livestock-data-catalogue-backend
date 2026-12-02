import { audit } from '@defra/cdp-auditing'

import { logSecurityEvent } from './security-event.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

function requestFor(credentials) {
  return { auth: { credentials }, headers: {}, logger: { warn: vi.fn() } }
}

describe('#logSecurityEvent', () => {
  test('logs the reason without a user before a token has been accepted', () => {
    const request = requestFor(null)

    logSecurityEvent(request, {
      reason: 'ERR_VALIDATION_FAILED',
      message: 'Request validation failed'
    })

    expect(request.logger.warn).toHaveBeenCalledWith(
      {
        event: {
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
          reason: 'ERR_VALIDATION_FAILED'
        }
      },
      'Request validation failed'
    )
  })

  test('logs only the user’s object ID once a token has been accepted', () => {
    const request = requestFor({
      user: { id: '00000000-0000-4000-8000-000000000001' },
      scope: ['CatalogueUser']
    })

    logSecurityEvent(request, {
      reason: 'FORBIDDEN',
      message: 'Access refused'
    })

    expect(request.logger.warn.mock.calls[0][0].user).toEqual({
      id: '00000000-0000-4000-8000-000000000001'
    })
  })

  test('sends the same event to the audit stream for the SOC, with only the reason and the user’s object ID', () => {
    const request = requestFor({
      user: { id: '00000000-0000-4000-8000-000000000001' },
      scope: ['CatalogueUser']
    })

    logSecurityEvent(request, {
      reason: 'ERR_RATE_LIMIT_REACHED',
      message: 'Rate limit reached',
      fields: { rateLimit: { kind: 'changes' } }
    })

    expect(audit).toHaveBeenCalledWith(
      {
        event: {
          category: ['web'],
          type: ['denied'],
          outcome: 'failure',
          reason: 'ERR_RATE_LIMIT_REACHED'
        },
        user: { id: '00000000-0000-4000-8000-000000000001' }
      },
      'Rate limit reached'
    )
  })
})
