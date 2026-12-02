import Joi from 'joi'

import {
  attributesOfNewResource,
  newResourceContent,
  newResourceDocument
} from './new-resource.js'

const schema = newResourceDocument({
  name: Joi.string().required(),
  description: Joi.string()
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

describe('#a document that creates a resource', () => {
  test('accepts data with a type and the listed attributes', () => {
    expect(
      problemsWith({
        data: { type: 'domains', attributes: { name: 'Welfare' } }
      })
    ).toEqual([])
  })

  test.each([
    ['nothing', null, ''],
    ['no data', {}, 'data'],
    ['no type', { data: { attributes: { name: 'Welfare' } } }, 'data/type'],
    ['no attributes', { data: { type: 'domains' } }, 'data/attributes'],
    [
      'no required attribute',
      { data: { type: 'domains', attributes: {} } },
      'data/attributes/name'
    ]
  ])('refuses a document with %s', (_description, document, path) => {
    expect(problemsWith(document)).toContainEqual(
      expect.objectContaining({ path })
    )
  })

  test.each([
    [
      'an attribute',
      { type: 'domains', attributes: { name: 'Welfare', colour: 'green' } },
      'data/attributes/colour'
    ],
    [
      'a member of data',
      {
        type: 'domains',
        attributes: { name: 'Welfare' },
        relationships: {}
      },
      'data/relationships'
    ]
  ])('refuses an unknown %s, never ignoring it', (_description, data, path) => {
    expect(problemsWith({ data })).toEqual([{ path, type: 'object.unknown' }])
  })

  test('refuses an unknown top-level member', () => {
    expect(
      problemsWith({
        data: { type: 'domains', attributes: { name: 'Welfare' } },
        meta: {}
      })
    ).toEqual([{ path: 'meta', type: 'object.unknown' }])
  })

  test('lets a client-generated id through, so the route can refuse it with 403', () => {
    expect(
      problemsWith({
        data: {
          type: 'domains',
          id: 'WELFARE',
          attributes: { name: 'Welfare' }
        }
      })
    ).toEqual([])
  })
})

describe('#the attributes of a new resource', () => {
  test('are the document’s attributes when its type is the address’s', () => {
    const attributes = { name: 'Welfare' }

    expect(
      attributesOfNewResource(
        { data: { type: 'domains', attributes } },
        'domains'
      )
    ).toBe(attributes)
  })

  test('refuses another type with 409 ID_MISMATCH, pointing at the type', () => {
    const { status, errors } = errorsThrownBy(() =>
      attributesOfNewResource(
        { data: { type: 'categories', attributes: {} } },
        'domains'
      )
    )

    expect(status).toBe(409)
    expect(errors).toEqual([
      expect.objectContaining({
        status: '409',
        code: 'ID_MISMATCH',
        source: { pointer: '/data/type' }
      })
    ])
  })

  test.each([
    ['text', 'WELFARE'],
    ['null', null]
  ])(
    'refuses a client-generated id given as %s with 403 READ_ONLY',
    (_description, id) => {
      const { status, errors } = errorsThrownBy(() =>
        attributesOfNewResource(
          { data: { type: 'domains', id, attributes: {} } },
          'domains'
        )
      )

      expect(status).toBe(403)
      expect(errors).toEqual([
        expect.objectContaining({
          status: '403',
          code: 'READ_ONLY',
          source: { pointer: '/data/id' }
        })
      ])
    }
  )

  test('refuses another type before an id, as the rules order them', () => {
    const { errors } = errorsThrownBy(() =>
      attributesOfNewResource(
        { data: { type: 'categories', id: 'WELFARE', attributes: {} } },
        'domains'
      )
    )

    expect(errors.map(({ code }) => code)).toEqual(['ID_MISMATCH'])
  })
})

describe('#a document that creates a resource with relationships', () => {
  const withRelationships = newResourceDocument(
    { name: Joi.string().required() },
    { domain: Joi.object({ data: Joi.object() }).required() }
  )

  function problemsWithRelationships(document) {
    const { error } = withRelationships.validate(document, {
      abortEarly: false
    })
    return error
      ? error.details.map(({ path, type }) => ({ path: path.join('/'), type }))
      : []
  }

  test('accepts the listed relationships', () => {
    expect(
      problemsWithRelationships({
        data: {
          type: 'organisations',
          attributes: { name: 'Example Agency' },
          relationships: { domain: { data: {} } }
        }
      })
    ).toEqual([])
  })

  test.each([
    ['no relationships', undefined, 'data/relationships'],
    ['no required relationship', {}, 'data/relationships/domain']
  ])('refuses a document with %s', (_description, relationships, path) => {
    expect(
      problemsWithRelationships({
        data: {
          type: 'organisations',
          attributes: { name: 'Example Agency' },
          relationships
        }
      })
    ).toEqual([{ path, type: 'any.required' }])
  })

  test('refuses an unknown relationship, never ignoring it', () => {
    expect(
      problemsWithRelationships({
        data: {
          type: 'organisations',
          attributes: { name: 'Example Agency' },
          relationships: { domain: { data: {} }, colour: { data: null } }
        }
      })
    ).toEqual([{ path: 'data/relationships/colour', type: 'object.unknown' }])
  })

  test('lets the relationships be left out when none is needed', () => {
    const optional = newResourceDocument(
      { name: Joi.string().required() },
      { domain: Joi.object({ data: Joi.object() }) },
      { relationshipsRequired: false }
    )
    const document = (relationships) => ({
      data: {
        type: 'distributions',
        attributes: { name: 'Example API' },
        ...(relationships && { relationships })
      }
    })

    expect(optional.validate(document()).error).toBeUndefined()
    expect(optional.validate(document({})).error).toBeUndefined()
    expect(
      optional.validate(document({ colour: { data: null } })).error.details[0]
        .type
    ).toBe('object.unknown')
  })
})

describe('#the content of a new resource', () => {
  test('is the document’s attributes and relationships', () => {
    const attributes = { name: 'Example Agency' }
    const relationships = { parentOrganisation: { data: null } }

    expect(
      newResourceContent(
        { data: { type: 'organisations', attributes, relationships } },
        'organisations'
      )
    ).toEqual({ attributes, relationships })
  })

  test('has no relationships when the document sends none', () => {
    expect(
      newResourceContent(
        { data: { type: 'domains', attributes: { name: 'Welfare' } } },
        'domains'
      )
    ).toEqual({ attributes: { name: 'Welfare' }, relationships: {} })
  })

  test('refuses a client-generated id with 403 READ_ONLY, as for attributes alone', () => {
    const { status, errors } = errorsThrownBy(() =>
      newResourceContent(
        { data: { type: 'organisations', id: 'x', attributes: {} } },
        'organisations'
      )
    )

    expect(status).toBe(403)
    expect(errors.map(({ code }) => code)).toEqual(['READ_ONLY'])
  })
})
