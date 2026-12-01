import { logRecordSaved } from './record-saved.js'

const RECORD_ID = '00000000-0000-4000-8000-000000000001'

describe('#logRecordSaved', () => {
  test('logs one database change event with only the record’s ID, never who saved it', () => {
    const request = {
      auth: {
        credentials: { user: { id: 'eeeeeeee-5555-4555-8555-555555555555' } }
      },
      logger: { info: vi.fn() }
    }

    logRecordSaved(
      request,
      {
        record: 'organisation',
        action: 'organisation-created',
        message: 'Organisation created'
      },
      RECORD_ID
    )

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
})
