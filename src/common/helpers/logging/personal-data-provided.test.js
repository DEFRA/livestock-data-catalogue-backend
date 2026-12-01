import { audit } from '@defra/cdp-auditing'
import { getTraceId } from '@defra/hapi-tracing'

import { auditPersonalDataProvided } from '#/common/helpers/logging/personal-data-provided.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))
vi.mock('@defra/hapi-tracing', () => ({ getTraceId: vi.fn() }))

const USER_ID = '00000000-0000-4000-8000-000000000001'
const PERSON_IDS = [
  '00000000-0000-4000-8000-0000000000a1',
  '00000000-0000-4000-8000-0000000000a2'
]

function requestFor(userId) {
  return { auth: { credentials: { user: { id: userId } } } }
}

describe('#auditPersonalDataProvided', () => {
  test('records who received people’s details, and which people by ID, in the audit stream', () => {
    getTraceId.mockReturnValue('request-1')

    auditPersonalDataProvided(requestFor(USER_ID), {
      action: 'people-listed',
      subject: 'people',
      ids: PERSON_IDS
    })

    expect(audit).toHaveBeenCalledWith(
      {
        event: {
          category: ['web'],
          type: ['access'],
          action: 'people-listed',
          outcome: 'success'
        },
        user: { id: USER_ID },
        people: { ids: PERSON_IDS },
        trace: { id: 'request-1' }
      },
      'Personal data provided'
    )
  })

  test('leaves out a request ID that is not well formed', () => {
    getTraceId.mockReturnValue('not a request id\n{"log.level":"audit"}')

    auditPersonalDataProvided(requestFor(USER_ID), {
      action: 'directory-searched',
      subject: 'directoryUsers',
      ids: [PERSON_IDS[0]]
    })

    const [[event]] = audit.mock.calls
    expect(event).not.toHaveProperty('trace')
    expect(event.directoryUsers).toEqual({ ids: [PERSON_IDS[0]] })
  })

  test('records nothing when no one’s details were given', () => {
    auditPersonalDataProvided(requestFor(USER_ID), {
      action: 'people-listed',
      subject: 'people',
      ids: []
    })

    expect(audit).not.toHaveBeenCalled()
  })

  test('records a copy of the IDs, so a later change to the list can’t change the event', () => {
    const ids = [...PERSON_IDS]

    auditPersonalDataProvided(requestFor(USER_ID), {
      action: 'people-listed',
      subject: 'people',
      ids
    })
    ids.push('changed')

    expect(audit.mock.calls[0][0].people.ids).toEqual(PERSON_IDS)
  })
})
