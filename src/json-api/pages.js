import Joi from 'joi'

const FIRST_PAGE = 1
const MIN_PAGE_SIZE = 1
export const DEFAULT_PAGE_SIZE = 10
export const MAX_PAGE_SIZE = 100

const PAGE_NUMBER = 'page[number]'
const PAGE_SIZE = 'page[size]'

export const pageQueryParameters = Object.freeze({
  [PAGE_NUMBER]: Joi.number().integer().min(FIRST_PAGE).default(FIRST_PAGE),
  [PAGE_SIZE]: Joi.number()
    .integer()
    .min(MIN_PAGE_SIZE)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
})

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

export function pageMeta({ number, size }, total) {
  return {
    total,
    page: { number, size, totalPages: totalPagesOf(total, size) }
  }
}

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
