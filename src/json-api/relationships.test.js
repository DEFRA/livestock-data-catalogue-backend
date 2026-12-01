import Joi from 'joi'

import { linkedId, toOneRelationship } from './relationships.js'

function problemsWith(schema, value) {
  const { error } = schema.validate(value, { abortEarly: false })
  return error
    ? error.details.map(({ path, type }) => ({ path: path.join('/'), type }))
    : []
}

describe('#a to-one relationship in a request', () => {
  const required = toOneRelationship('organisationTypes', Joi.string())
  const removable = toOneRelationship('organisations', Joi.string(), {
    removable: true
  })

  test('accepts a linkage of its type', () => {
    expect(
      problemsWith(required, {
        data: { type: 'organisationTypes', id: 'EXECUTIVE_AGENCY' }
      })
    ).toEqual([])
  })

  test('refuses a linkage of another type as the wrong format', () => {
    expect(
      problemsWith(required, { data: { type: 'domains', id: 'ANIMAL' } })
    ).toEqual([{ path: 'data/type', type: 'any.only' }])
  })

  test.each([
    ['no type', { id: 'EXECUTIVE_AGENCY' }, 'data/type'],
    ['no id', { type: 'organisationTypes' }, 'data/id']
  ])('refuses a linkage with %s as missing', (_description, data, path) => {
    expect(problemsWith(required, { data })).toEqual([
      { path, type: 'any.required' }
    ])
  })

  test('refuses an unknown member of the linkage', () => {
    expect(
      problemsWith(required, {
        data: { type: 'organisationTypes', id: 'X', meta: {} }
      })
    ).toEqual([{ path: 'data/meta', type: 'object.unknown' }])
  })

  test.each([
    ['no data', {}],
    ['null data', { data: null }]
  ])(
    'reports %s as missing when the link cannot be removed',
    (_description, relationship) => {
      expect(problemsWith(required, relationship)).toEqual([
        { path: 'data', type: 'any.required' }
      ])
    }
  )

  test('accepts null data when the link can be removed', () => {
    expect(problemsWith(removable, { data: null })).toEqual([])
  })

  test('still needs data when the link can be removed', () => {
    expect(problemsWith(removable, {})).toEqual([
      { path: 'data', type: 'any.required' }
    ])
  })
})

describe('#the id a relationship links to', () => {
  test('is the linkage’s id', () => {
    expect(
      linkedId(
        { parentOrganisation: { data: { type: 'organisations', id: 'x' } } },
        'parentOrganisation'
      )
    ).toBe('x')
  })

  test('is null when the request removes the link', () => {
    expect(
      linkedId({ parentOrganisation: { data: null } }, 'parentOrganisation')
    ).toBeNull()
  })

  test('is undefined when the request does not send the relationship', () => {
    expect(linkedId({}, 'parentOrganisation')).toBeUndefined()
  })
})
