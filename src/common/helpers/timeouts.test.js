import {
  TimeoutError,
  fetchUntilAborted,
  readJsonUntilAborted,
  withTimeout
} from '#/common/helpers/timeouts.js'

describe('#withTimeout', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  test('gives the value of a call that finishes in time', async () => {
    await expect(withTimeout(Promise.resolve('done'), 1000)).resolves.toBe(
      'done'
    )
  })

  test('passes on the error of a call that fails in time', async () => {
    const failure = new Error('refused')

    await expect(withTimeout(Promise.reject(failure), 1000)).rejects.toBe(
      failure
    )
  })

  test('throws a TimeoutError when the call takes too long', async () => {
    vi.useFakeTimers()
    const waiting = withTimeout(new Promise(() => {}), 1000)
    const outcome = expect(waiting).rejects.toThrow(TimeoutError)

    await vi.advanceTimersByTimeAsync(1000)

    await outcome
    await expect(waiting).rejects.toMatchObject({
      name: 'TimeoutError',
      code: 'ETIMEDOUT'
    })
  })

  test('leaves no timer behind once the call has finished', async () => {
    vi.useFakeTimers()

    await withTimeout(Promise.resolve('done'), 1000)

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('#fetchUntilAborted', () => {
  afterEach(() => {
    globalThis.fetchMock.resetMocks()
  })

  test('gives the response of a request that finishes in time, sent with the signal', async () => {
    globalThis.fetchMock.mockResponse({ status: 200, body: 'ok' })
    const signal = AbortSignal.timeout(1000)

    const response = await fetchUntilAborted(
      'https://example.gov.uk/',
      { method: 'GET' },
      signal
    )

    expect(await response.text()).toBe('ok')
    expect(globalThis.fetchMock.mock.calls[0][1]).toEqual({
      method: 'GET',
      signal
    })
  })

  test('fails when the signal fires, even if the request never stops', async () => {
    globalThis.fetchMock.mockResponse(() => new Promise(() => {}))
    const signal = AbortSignal.timeout(10)

    await expect(
      fetchUntilAborted('https://example.gov.uk/', {}, signal)
    ).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(signal.aborted).toBe(true)
  })

  test('passes on the error of a request that fails', async () => {
    const failure = new TypeError('fetch failed')
    globalThis.fetchMock.mockReject(failure)

    await expect(
      fetchUntilAborted(
        'https://example.gov.uk/',
        {},
        AbortSignal.timeout(1000)
      )
    ).rejects.toBe(failure)
  })
})

describe('#readJsonUntilAborted', () => {
  test('gives the body as JSON when it comes in time', async () => {
    const response = new Response('{"done":true}')

    await expect(
      readJsonUntilAborted(response, AbortSignal.timeout(1000))
    ).resolves.toEqual({ done: true })
  })

  test('fails when the signal fires before the body has finished', async () => {
    const response = new Response(new ReadableStream({ start() {} }))

    await expect(
      readJsonUntilAborted(response, AbortSignal.timeout(10))
    ).rejects.toMatchObject({ name: 'TimeoutError' })
  })
})
