import Joi from 'joi'

import { changeContent, changedResourceDocument } from './changed-resource.js'

const ADDRESS = {
  type: 'organisations',
  id: '00000000-0000-4000-8000-000000000001'
}

const schema = changedResourceDocument({
  attributes: { name: Joi.string() },
  relationships: { parentOrganisation: Joi.object({ data: Joi.any() }) }
})

function problemsWith(document) {
  const { error } = schema.validate(document, { abortEarly: false })
  return error
    ? error.details.map(({ path, type }) => ({ path: path.join('/'), type }))
    : []
}

function errorsThrownBy(callback) {
  try {
    callback()
  } catch (error) {
    return { status: error.output.statusCode, errors: error.data.jsonApiErrors }
  }
  throw new Error('Nothing was thrown')
}

describe('#a document that changes a resource', () => {
  test.each([
    ['only attributes', { attributes: { name: 'Example Agency' } }],
    [
      'only relationships',
      { relationships: { parentOrganisation: { data: null } } }
    ],
    ['nothing to change', {}]
  ])('accepts a change with %s', (_description, members) => {
    expect(problemsWith({ data: { ...ADDRESS, ...members } })).toEqual([])
  })

  test.each([
    ['no data', {}, 'data'],
    ['no type', { data: { id: ADDRESS.id } }, 'data/type'],
    ['no id', { data: { type: ADDRESS.type } }, 'data/id']
  ])('refuses a document with %s', (_description, document, path) => {
    expect(problemsWith(document)).toEqual([{ path, type: 'any.required' }])
  })

  test.each([
    [
      'an attribute',
      { attributes: { colour: 'green' } },
      'data/attributes/colour'
    ],
    [
      'a relationship',
      { relationships: { owner: { data: null } } },
      'data/relationships/owner'
    ],
    ['a member of data', { meta: {} }, 'data/meta']
  ])(
    'refuses an unknown %s, never ignoring it',
    (_description, members, path) => {
      expect(problemsWith({ data: { ...ADDRESS, ...members } })).toEqual([
        { path, type: 'object.unknown' }
      ])
    }
  )
})

describe('#the content of a change', () => {
  test('is the attributes and relationships sent', () => {
    const attributes = { name: 'Example Agency' }
    const relationships = { parentOrganisation: { data: null } }

    expect(
      changeContent(
        { data: { ...ADDRESS, attributes, relationships } },
        ADDRESS
      )
    ).toEqual({ attributes, relationships })
  })

  test('is empty when the change sends no members', () => {
    expect(changeContent({ data: { ...ADDRESS } }, ADDRESS)).toEqual({
      attributes: {},
      relationships: {}
    })
  })

  test('refuses another type with 409 ID_MISMATCH, pointing at the type', () => {
    const { status, errors } = errorsThrownBy(() =>
      changeContent({ data: { ...ADDRESS, type: 'deliveryGroups' } }, ADDRESS)
    )

    expect(status).toBe(409)
    expect(errors).toEqual([
      expect.objectContaining({
        code: 'ID_MISMATCH',
        detail: 'The type does not match the address',
        source: { pointer: '/data/type' }
      })
    ])
  })

  test('refuses another id with 409 ID_MISMATCH, pointing at the id', () => {
    const { status, errors } = errorsThrownBy(() =>
      changeContent(
        {
          data: { ...ADDRESS, id: '00000000-0000-4000-8000-000000000002' }
        },
        ADDRESS
      )
    )

    expect(status).toBe(409)
    expect(errors).toEqual([
      expect.objectContaining({
        code: 'ID_MISMATCH',
        detail: 'The id does not match the address',
        source: { pointer: '/data/id' }
      })
    ])
  })
})
