import Joi from 'joi'

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  pageLinksAndMeta,
  pageMeta,
  pageQueryParameters,
  requestedPage
} from './pages.js'

const PATH = '/v1/organisations'
const query = Joi.object(pageQueryParameters)

function pageAddress(number, size) {
  return `${PATH}?page%5Bnumber%5D=${number}&page%5Bsize%5D=${size}`
}

describe('#pages of a list', () => {
  describe('the page asked for', () => {
    test('is the first page of 10 items when none is asked for', () => {
      const { value } = query.validate({})

      expect(requestedPage(value)).toEqual({ number: 1, size: 10, skip: 0 })
      expect(DEFAULT_PAGE_SIZE).toBe(10)
    })

    test('skips the items on the pages before it', () => {
      const { value } = query.validate({
        'page[number]': '3',
        'page[size]': '25'
      })

      expect(requestedPage(value)).toEqual({ number: 3, size: 25, skip: 50 })
    })

    test.each([
      ['page[number]', '0'],
      ['page[number]', '-1'],
      ['page[number]', '1.5'],
      ['page[number]', 'first'],
      ['page[number]', '99999999999999999999'],
      ['page[size]', '0'],
      ['page[size]', String(MAX_PAGE_SIZE + 1)],
      ['page[size]', '2.5'],
      ['page[size]', 'all']
    ])('refuses %s=%s', (parameter, value) => {
      const { error } = query.validate({ [parameter]: value })

      expect(error.details.map(({ path }) => path[0])).toEqual([parameter])
    })

    test('accepts a page of up to 100 items', () => {
      expect(query.validate({ 'page[size]': '100' }).error).toBeUndefined()
      expect(MAX_PAGE_SIZE).toBe(100)
    })
  })

  describe('links and meta', () => {
    test('link a middle page to the pages around it', () => {
      expect(pageLinksAndMeta(PATH, { number: 2, size: 10 }, 35)).toEqual({
        links: {
          self: pageAddress(2, 10),
          first: pageAddress(1, 10),
          prev: pageAddress(1, 10),
          next: pageAddress(3, 10),
          last: pageAddress(4, 10)
        },
        meta: { total: 35, page: { number: 2, size: 10, totalPages: 4 } }
      })
    })

    test('have no previous page on the first page, and no next page on the last', () => {
      const { links } = pageLinksAndMeta(PATH, { number: 1, size: 10 }, 10)

      expect(links.prev).toBeNull()
      expect(links.next).toBeNull()
      expect(links.last).toBe(pageAddress(1, 10))
    })

    test('give an empty list 0 pages, with the first page as the last', () => {
      expect(pageLinksAndMeta(PATH, { number: 1, size: 10 }, 0)).toEqual({
        links: {
          self: pageAddress(1, 10),
          first: pageAddress(1, 10),
          prev: null,
          next: null,
          last: pageAddress(1, 10)
        },
        meta: { total: 0, page: { number: 1, size: 10, totalPages: 0 } }
      })
    })

    test('link a page past the last back to the last page', () => {
      const { links, meta } = pageLinksAndMeta(
        PATH,
        { number: 9, size: 10 },
        25
      )

      expect(links.prev).toBe(pageAddress(3, 10))
      expect(links.next).toBeNull()
      expect(meta).toEqual({
        total: 25,
        page: { number: 9, size: 10, totalPages: 3 }
      })
    })

    test('keep the other query parameters the route allows, such as include', () => {
      const { links } = pageLinksAndMeta(
        '/v1/people',
        { number: 2, size: 10 },
        25,
        {
          include: 'organisation'
        }
      )

      expect(links).toEqual({
        self: '/v1/people?include=organisation&page%5Bnumber%5D=2&page%5Bsize%5D=10',
        first:
          '/v1/people?include=organisation&page%5Bnumber%5D=1&page%5Bsize%5D=10',
        prev: '/v1/people?include=organisation&page%5Bnumber%5D=1&page%5Bsize%5D=10',
        next: '/v1/people?include=organisation&page%5Bnumber%5D=3&page%5Bsize%5D=10',
        last: '/v1/people?include=organisation&page%5Bnumber%5D=3&page%5Bsize%5D=10'
      })
    })
  })

  describe('meta on its own', () => {
    test('gives the total and the page, for a search sent by POST', () => {
      expect(pageMeta({ number: 1, size: 10 }, 11)).toEqual({
        total: 11,
        page: { number: 1, size: 10, totalPages: 2 }
      })
    })
  })
})
