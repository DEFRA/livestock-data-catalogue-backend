import {
  countPublication,
  countReturnToDraft,
  metricNames
} from '#/common/helpers/catalogue-metrics.js'

function requestWithMetrics() {
  return { metrics: { counter: vi.fn().mockResolvedValue(undefined) } }
}

describe('#catalogue metrics (service plan, section 11)', () => {
  test('counts a publication', () => {
    const request = requestWithMetrics()

    countPublication(request)

    expect(request.metrics.counter).toHaveBeenCalledExactlyOnceWith(
      metricNames.published,
      1
    )
  })

  test('counts a return to Draft', () => {
    const request = requestWithMetrics()

    countReturnToDraft(request, { returnedToDraft: true })

    expect(request.metrics.counter).toHaveBeenCalledExactlyOnceWith(
      metricNames.returnedToDraft,
      1
    )
  })

  test('counts nothing for a change that keeps the publication state', () => {
    const request = requestWithMetrics()

    countReturnToDraft(request, { returnedToDraft: false })

    expect(request.metrics.counter).not.toHaveBeenCalled()
  })
})
