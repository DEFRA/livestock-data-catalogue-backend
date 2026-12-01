import Joi from 'joi'

// Pages are numbered from 1, and hold 10 items unless asked for up to 100
// (API, section 4.4)
const FIRST_PAGE = 1
const MIN_PAGE_SIZE = 1
export const DEFAULT_PAGE_SIZE = 10
export const MAX_PAGE_SIZE = 100

const PAGE_NUMBER = 'page[number]'
const PAGE_SIZE = 'page[size]'

/**
 * The Joi rules for a list's `page[number]` and `page[size]` query
 * parameters. Anything that isn't a whole number in range gets 400
 * INVALID_QUERY_PARAMETER.
 */
export const pageQueryParameters = Object.freeze({
  [PAGE_NUMBER]: Joi.number().integer().min(FIRST_PAGE).default(FIRST_PAGE),
  [PAGE_SIZE]: Joi.number()
    .integer()
    .min(MIN_PAGE_SIZE)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
})

/**
 * The page a validated query asks for, and how many items come before it.
 * @param {Record<string, number>} query
 * @returns {{ number: number, size: number, skip: number }}
 */
export function requestedPage(query) {
  const number = query[PAGE_NUMBER]
  const size = query[PAGE_SIZE]
  return { number, size, skip: (number - FIRST_PAGE) * size }
}

function pageAddress(path, number, size, otherParameters) {
  const query = new URLSearchParams({
    ...otherParameters,
    [PAGE_NUMBER]: String(number),
    [PAGE_SIZE]: String(size)
  })
  return `${path}?${query}`
}

function totalPagesOf(total, size) {
  return Math.ceil(total / size)
}

/**
 * The `meta` of a page of a list: how many items there are, and the page
 * (API, section 4.4). A search sent by POST has no page links, so it gives
 * only this.
 * @param {{ number: number, size: number }} page
 * @param {number} total how many items the list holds
 * @returns {{ total: number, page: { number: number, size: number, totalPages: number } }}
 */
export function pageMeta({ number, size }, total) {
  return {
    total,
    page: { number, size, totalPages: totalPagesOf(total, size) }
  }
}

/**
 * The `links` and `meta` of a page of a list (API, section 4.4). A page past
 * the last has no items, links back to the last page, and still gives the
 * total.
 * @param {string} path the list's address, such as `/v1/organisations`
 * @param {{ number: number, size: number }} page
 * @param {number} total how many items the list holds
 * @param {Record<string, string>} [otherParameters] query parameters each
 *   link keeps, such as `include`, validated by the route
 * @returns {{ links: object, meta: object }}
 */
export function pageLinksAndMeta(
  path,
  { number, size },
  total,
  otherParameters = {}
) {
  const totalPages = totalPagesOf(total, size)
  const lastPage = Math.max(totalPages, FIRST_PAGE)
  const address = (pageNumber) =>
    pageAddress(path, pageNumber, size, otherParameters)

  return {
    links: {
      self: address(number),
      first: address(FIRST_PAGE),
      prev:
        number > FIRST_PAGE ? address(Math.min(number - 1, lastPage)) : null,
      next: number < totalPages ? address(number + 1) : null,
      last: address(lastPage)
    },
    meta: pageMeta({ number, size }, total)
  }
}
