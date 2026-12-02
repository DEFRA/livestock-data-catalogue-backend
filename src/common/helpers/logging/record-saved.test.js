import { audit } from '@defra/cdp-auditing'

import { logRecordSaved } from './record-saved.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

const RECORD_ID = '00000000-0000-4000-8000-000000000001'
const USER_ID = 'eeeeeeee-5555-4555-8555-555555555555'

const CREATED = Object.freeze({
  record: 'organisation',
  action: 'organisation-created',
  message: 'Organisation created',
  roleCode: 'CATALOGUE_ADMINISTRATOR'
})

const ITEM_REMOVED = Object.freeze({
  record: 'dataAsset',
  action: 'distribution-removed',
  message: 'Distribution removed',
  roleCode: 'DATA_STEWARD'
})

function requestFor(userId) {
  return {
    auth: { credentials: { user: { id: userId } } },
    headers: {},
    logger: { info: vi.fn() }
  }
}

describe('#logRecordSaved', () => {
  test('logs one database change event with only the record’s ID, never who saved it', () => {
    const request = requestFor(USER_ID)

    logRecordSaved(request, CREATED, RECORD_ID)

    expect(request.logger.info).toHaveBeenCalledTimes(1)
    expect(request.logger.info).toHaveBeenCalledWith(
      {
        event: {
          category: ['database'],
          type: ['change'],
          action: 'organisation-created',
          outcome: 'success'
        },
        organisation: { id: RECORD_ID }
      },
      'Organisation created'
    )
  })

  test('sends one audit event with the record’s ID, who saved it and the role they acted in', () => {
    logRecordSaved(requestFor(USER_ID), CREATED, RECORD_ID)

    expect(audit).toHaveBeenCalledTimes(1)
    expect(audit).toHaveBeenCalledWith(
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
    )
  })

  test('sends the names of the members a material change changed in the audit event only', () => {
    const request = requestFor(USER_ID)

    logRecordSaved(
      request,
      {
        record: 'dataAsset',
        action: 'data-asset-created',
        message: 'Data asset created',
        roleCode: 'DATA_STEWARD'
      },
      'DA11111',
      { memberNames: ['titleName'] }
    )

    expect(audit.mock.calls[0][0].change).toEqual({
      memberNames: ['titleName']
    })
    expect(request.logger.info.mock.calls[0][0]).not.toHaveProperty('change')
  })

  test('names the item a change to a data asset’s items saved, by its ID, in the log line and the audit event', () => {
    const request = requestFor(USER_ID)

    logRecordSaved(request, ITEM_REMOVED, 'DA11111', {
      memberNames: ['distributions'],
      item: { record: 'distribution', id: RECORD_ID }
    })

    expect(request.logger.info.mock.calls[0][0]).toMatchObject({
      dataAsset: { id: 'DA11111' },
      distribution: { id: RECORD_ID }
    })
    expect(audit.mock.calls[0][0]).toMatchObject({
      dataAsset: { id: 'DA11111' },
      distribution: { id: RECORD_ID },
      change: { memberNames: ['distributions'] }
    })
  })

  test('names every item one change saved, such as the Data Owner assignments a change of Data Owner ends and adds', () => {
    const request = requestFor(USER_ID)
    const ENDED_ID = '00000000-0000-4000-8000-000000000002'

    logRecordSaved(
      request,
      { ...ITEM_REMOVED, action: 'data-owner-changed' },
      'DA11111',
      {
        item: [
          { record: 'governanceAssignment', id: RECORD_ID },
          { record: 'endedGovernanceAssignment', id: ENDED_ID }
        ]
      }
    )

    const subject = {
      dataAsset: { id: 'DA11111' },
      governanceAssignment: { id: RECORD_ID },
      endedGovernanceAssignment: { id: ENDED_ID }
    }
    expect(request.logger.info.mock.calls[0][0]).toMatchObject(subject)
    expect(audit.mock.calls[0][0]).toMatchObject(subject)
  })

  test.each([['dataAsset'], ['event'], ['user'], ['change'], ['keyword']])(
    'refuses an item recorded as %j, so it can never replace a field of the line or the event, and logs nothing',
    (record) => {
      const request = requestFor(USER_ID)

      expect(() =>
        logRecordSaved(request, ITEM_REMOVED, 'DA11111', {
          item: { record, id: RECORD_ID }
        })
      ).toThrow(TypeError)
      expect(request.logger.info).not.toHaveBeenCalled()
      expect(audit).not.toHaveBeenCalled()
    }
  )
})
