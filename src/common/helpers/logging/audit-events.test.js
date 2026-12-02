import { audit } from '@defra/cdp-auditing'
import { getTraceId } from '@defra/hapi-tracing'

import {
  auditChangeSaved,
  auditPersonalData,
  auditSecurityEvent
} from '#/common/helpers/logging/audit-events.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))
vi.mock('@defra/hapi-tracing', () => ({ getTraceId: vi.fn() }))

const USER_ID = '00000000-0000-4000-8000-000000000001'
const RECORD_ID = '00000000-0000-4000-8000-0000000000a1'
const TRACING_HEADER = 'x-cdp-request-id'

function requestFor(userId, headers = {}) {
  return {
    auth: { credentials: userId ? { user: { id: userId } } : null },
    headers
  }
}

function sentEvent() {
  expect(audit).toHaveBeenCalledTimes(1)
  return audit.mock.calls[0]
}

describe('#audit events', () => {
  beforeEach(() => {
    getTraceId.mockReturnValue(undefined)
  })

  describe('auditSecurityEvent', () => {
    test('sends the reason and the user’s Entra Object ID, and nothing else', () => {
      getTraceId.mockReturnValue('request-1')

      auditSecurityEvent(requestFor(USER_ID), {
        category: ['web'],
        reason: 'ERR_RATE_LIMIT_REACHED',
        message: 'Rate limit reached'
      })

      expect(sentEvent()).toEqual([
        {
          event: {
            category: ['web'],
            type: ['denied'],
            outcome: 'failure',
            reason: 'ERR_RATE_LIMIT_REACHED'
          },
          user: { id: USER_ID },
          trace: { id: 'request-1' }
        },
        'Rate limit reached'
      ])
    })

    test('sends no user when no token was accepted', () => {
      auditSecurityEvent(requestFor(null), {
        category: ['authentication'],
        reason: 'ERR_BEARER_TOKEN_MISSING',
        message: 'Access token rejected'
      })

      const [event] = sentEvent()
      expect(event).not.toHaveProperty('user')
      expect(event.event.category).toEqual(['authentication'])
    })

    test('reads the trace ID from the request header once the response is sent, and leaves out one that is not well formed', () => {
      auditSecurityEvent(
        requestFor(USER_ID, { [TRACING_HEADER]: 'request-2' }),
        { category: ['web'], reason: 'FORBIDDEN', message: 'Access refused' }
      )
      auditSecurityEvent(
        requestFor(USER_ID, {
          [TRACING_HEADER]: 'not an id\n{"log.level":"audit"}'
        }),
        { category: ['web'], reason: 'FORBIDDEN', message: 'Access refused' }
      )

      expect(audit.mock.calls[0][0].trace).toEqual({ id: 'request-2' })
      expect(audit.mock.calls[1][0]).not.toHaveProperty('trace')
    })
  })

  describe('auditChangeSaved', () => {
    test('sends what happened, to which record, who did it and the role they acted in', () => {
      auditChangeSaved(requestFor(USER_ID), {
        action: 'organisation-created',
        message: 'Organisation created',
        roleCode: 'CATALOGUE_ADMINISTRATOR',
        subject: { organisation: { id: RECORD_ID } }
      })

      expect(sentEvent()).toEqual([
        {
          event: {
            category: ['database'],
            type: ['change'],
            action: 'organisation-created',
            outcome: 'success'
          },
          user: { id: USER_ID, roles: ['CATALOGUE_ADMINISTRATOR'] },
          organisation: { id: RECORD_ID }
        },
        'Organisation created'
      ])
    })

    test('a subject can never replace what happened, who did it or the change', () => {
      auditChangeSaved(requestFor(USER_ID), {
        action: 'distribution-removed',
        message: 'Distribution removed',
        roleCode: 'DATA_STEWARD',
        subject: {
          dataAsset: { id: 'DA11111' },
          event: { action: 'forged' },
          user: { id: 'forged' },
          change: { memberNames: [] }
        },
        memberNames: ['distributions']
      })

      const [event] = sentEvent()
      expect(event.event.action).toBe('distribution-removed')
      expect(event.user).toEqual({ id: USER_ID, roles: ['DATA_STEWARD'] })
      expect(event.change).toEqual({ memberNames: ['distributions'] })
      expect(event.dataAsset).toEqual({ id: 'DA11111' })
    })

    test('sends a copy of the names of the members a material change changed', () => {
      const memberNames = ['titleName', 'description']

      auditChangeSaved(requestFor(USER_ID), {
        action: 'data-asset-created',
        message: 'Data asset created',
        roleCode: 'DATA_STEWARD',
        subject: { dataAsset: { id: 'DA11111' } },
        memberNames
      })
      memberNames.push('changed')

      expect(sentEvent()[0].change).toEqual({
        memberNames: ['titleName', 'description']
      })
    })
  })

  describe('auditPersonalData', () => {
    test('sends who received people’s details and which people, by ID', () => {
      auditPersonalData(requestFor(USER_ID), {
        action: 'people-listed',
        subject: 'people',
        ids: [RECORD_ID]
      })

      expect(sentEvent()).toEqual([
        {
          event: {
            category: ['web'],
            type: ['access'],
            action: 'people-listed',
            outcome: 'success'
          },
          user: { id: USER_ID },
          people: { ids: [RECORD_ID] }
        },
        'Personal data provided'
      ])
    })
  })
})
