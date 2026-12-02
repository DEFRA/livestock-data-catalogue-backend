import Joi from 'joi'

import {
  NEGATIVE_BYTE_SIZE,
  NOT_A_WEB_ADDRESS,
  SEARCH_TEXT_TOO_LONG,
  notRemovable,
  requestFields
} from './request-fields.js'

// The Joi error types a value gets, as Hapi validates a request: every
// problem, with conversions such as trimming applied
function problemsWith(schema, value) {
  const { error } = schema.validate(value, { abortEarly: false })
  return error ? error.details.map(({ type }) => type) : []
}

function convertedValue(schema, value) {
  return Joi.attempt(value, schema)
}

describe('#request fields', () => {
  describe('a code', () => {
    test.each([
      ['capital letters', 'ANIMAL'],
      ['capital letters and digits joined by _', 'DATA_OWNER_2'],
      ['capital letters joined by -', 'GB-ENG'],
      ['50 characters', 'C'.repeat(50)]
    ])('accepts %s', (_description, code) => {
      expect(problemsWith(requestFields.code, code)).toEqual([])
    })

    test.each([
      ['lower case letters', 'animal'],
      ['a space', 'NEW VALUE'],
      ['a leading underscore', '_ANIMAL'],
      ['2 joining characters together', 'DATA__OWNER'],
      ['a full stop', 'V1.0']
    ])('refuses %s as the wrong format', (_description, code) => {
      expect(problemsWith(requestFields.code, code)).toEqual([
        'string.pattern.base'
      ])
    })

    test('refuses a code over 50 characters as too long', () => {
      expect(problemsWith(requestFields.code, 'C'.repeat(51))).toContain(
        'string.max'
      )
    })

    test('is never trimmed, because a code is kept exactly as typed', () => {
      expect(problemsWith(requestFields.code, ' ANIMAL ')).toEqual([
        'string.pattern.base'
      ])
    })

    test('treats an empty code as not sent, so a required code is missing', () => {
      expect(problemsWith(requestFields.code.required(), '')).toEqual([
        'any.required'
      ])
    })
  })

  describe('a name', () => {
    test('is trimmed', () => {
      expect(convertedValue(requestFields.name, '  Welfare  ')).toBe('Welfare')
    })

    test('is normalised to Unicode NFC, so the same name always compares the same', () => {
      const decomposed = 'Cafe\u0301'

      expect(convertedValue(requestFields.name, decomposed)).toBe('Caf\u00e9')
    })

    test('accepts 200 characters', () => {
      expect(problemsWith(requestFields.name, 'N'.repeat(200))).toEqual([])
    })

    test('refuses over 200 characters as too long', () => {
      expect(problemsWith(requestFields.name, 'N'.repeat(201))).toEqual([
        'string.max'
      ])
    })

    test('treats a name of only spaces as not sent, so a required name is missing', () => {
      expect(convertedValue(requestFields.name, '   ')).toBeUndefined()
      expect(problemsWith(requestFields.name.required(), '   ')).toEqual([
        'any.required'
      ])
    })

    test.each([
      ['Welsh', 'Gŵyl Defaid'],
      ['an accent', 'Café'],
      ['punctuation', 'Disease & Testing (England)'],
      ['a curly apostrophe and a dash', 'Côte d’Ivoire – example'],
      ['a circumflex on y', 'Llŷn Peninsula']
    ])('accepts a name with %s', (_description, name) => {
      expect(problemsWith(requestFields.name, name)).toEqual([])
    })

    test.each([
      ['a null character', 'Wel\u0000fare'],
      ['an escape character', 'Wel\u001Bfare'],
      ['a line break', 'Wel\r\nfare'],
      ['a tab', 'Wel\tfare'],
      ['a direction override, which shows text reversed', 'Welfare \u202Eeman'],
      ['an Arabic letter mark', 'Wel\u061Cfare'],
      ['a zero-width space', 'Wel\u200Bfare'],
      ['only a zero-width space', '\u200B'],
      ['a byte order mark inside it', 'Wel\uFEFFfare'],
      ['a soft hyphen', 'Wel\u00ADfare'],
      ['tag characters, which can hide text', 'Welfare\u{E0041}\u{E0042}'],
      ['only tag characters', '\u{E0041}\u{E0042}'],
      ['a line separator', 'Wel\u2028fare'],
      ['a paragraph separator', 'Wel\u2029fare'],
      ['only a character that shows as blank', '\u3164'],
      ['a braille blank', 'Wel\u2800fare'],
      ['a variation selector', 'Wel\uFE0Ffare'],
      ['a supplementary variation selector', 'Wel\u{E0100}fare'],
      ['a combining grapheme joiner', 'Wel\u034Ffare'],
      ['a Khmer vowel that does not show', 'Wel\u17B4fare'],
      ['an unassigned tag-block character', 'Welfare\u{E0080}'],
      ['a reserved invisible character', 'Wel\uFFF0fare'],
      ['a private-use character', 'Wel\uE000fare'],
      ['a lone surrogate', 'Wel\uD800fare'],
      ['the noncharacter that sorts last', 'Wel\uFFFFfare'],
      ['the noncharacter that sorts first', 'Wel\uFFFEfare'],
      ['a noncharacter in the Arabic block', 'Wel\uFDD0fare'],
      ['a supplementary noncharacter', 'Welfare\u{10FFFF}']
    ])('refuses a name with %s', (_description, name) => {
      expect(problemsWith(requestFields.name, name)).toEqual([
        'string.pattern.invert.base'
      ])
    })
  })

  describe('other text', () => {
    test('accepts 2,000 characters and refuses more', () => {
      expect(problemsWith(requestFields.text, 'T'.repeat(2000))).toEqual([])
      expect(problemsWith(requestFields.text, 'T'.repeat(2001))).toEqual([
        'string.max'
      ])
    })

    test('keeps line breaks, written as a new line', () => {
      expect(
        convertedValue(requestFields.text, 'One\r\nTwo\rThree\nFour')
      ).toBe('One\nTwo\nThree\nFour')
    })

    test.each([
      ['a null character', 'An example\u0000'],
      ['a tab', 'An\texample'],
      ['a direction override', 'An \u202Eexample'],
      ['a zero-width space', 'An\u200Bexample'],
      ['tag characters', 'An example\u{E0041}'],
      ['a paragraph separator instead of a line break', 'One\u2029Two']
    ])('refuses text with %s', (_description, text) => {
      expect(problemsWith(requestFields.text, text)).toEqual([
        'string.pattern.invert.base'
      ])
    })

    test('leaves out optional text that is empty once trimmed', () => {
      const schema = Joi.object({ description: requestFields.text })

      expect(convertedValue(schema, { description: '  ' })).toEqual({})
    })
  })

  describe('a web address (BQ24)', () => {
    test.each([
      ['https', 'https://vocabulary.example.gov.uk/terms/cattle'],
      ['http', 'http://www.example.gov.uk'],
      ['a port, query and fragment', 'https://www.example.gov.uk:8443/a?b=c#d'],
      ['percent-encoding', 'https://www.example.gov.uk/a%20b'],
      [
        'an international host in its xn-- form',
        'https://xn--bcher-kva.example'
      ]
    ])('accepts an address with %s', (_description, address) => {
      expect(problemsWith(requestFields.webAddress, address)).toEqual([])
    })

    test('is trimmed', () => {
      expect(
        convertedValue(requestFields.webAddress, ' https://www.example.gov.uk ')
      ).toBe('https://www.example.gov.uk')
    })

    test('is left out when it is empty once trimmed', () => {
      const schema = Joi.object({ reference: requestFields.webAddress })

      expect(convertedValue(schema, { reference: ' ' })).toEqual({})
    })

    test.each([
      ['a javascript: address', 'javascript:alert(1)'],
      ['a data: address', 'data:text/html,example'],
      ['an ftp address', 'ftp://files.example.gov.uk/terms'],
      ['a mailto: address', 'mailto:someone@example.gov.uk'],
      [
        'a broker address, which only broker references allow',
        'amqps://broker.example.gov.uk'
      ],
      ['a relative address', '/terms/cattle'],
      ['no address at all', 'not an address'],
      ['a space', 'https://www.example.gov.uk/a b'],
      ['a control character', 'https://www.example.gov.uk/a\u0007b'],
      ['a user name and password', 'https://user:secret@www.example.gov.uk'],
      ['a host that is not ASCII', 'https://bücher.example'],
      ['an IP version 6 host', 'https://[::1]/'],
      ['broken percent-encoding', 'https://www.example.gov.uk/%zz'],
      ['a character a URI never holds', 'https://www.example.gov.uk/a<b>'],
      ['a scheme in capitals', 'HTTPS://www.example.gov.uk']
    ])('refuses %s as not a web address', (_description, address) => {
      expect(problemsWith(requestFields.webAddress, address)).toEqual([
        NOT_A_WEB_ADDRESS
      ])
    })

    test('accepts 2,048 characters and refuses more as too long', () => {
      const start = 'https://www.example.gov.uk/'
      const longest = start + 'a'.repeat(2048 - start.length)

      expect(problemsWith(requestFields.webAddress, longest)).toEqual([])
      expect(problemsWith(requestFields.webAddress, `${longest}a`)).toEqual([
        'string.max'
      ])
    })
  })

  describe('a broker address (S18, BQ24, A2)', () => {
    test.each([
      ['amqps, S18’s own example', 'amqps://broker.example.gov.uk'],
      ['amqp', 'amqp://broker.example.gov.uk:5672/example'],
      ['mqtts', 'mqtts://broker.example.gov.uk:8883'],
      ['mqtt', 'mqtt://broker.example.gov.uk'],
      ['kafka', 'kafka://broker.example.gov.uk:9092'],
      ['https', 'https://broker.example.gov.uk/events'],
      ['http', 'http://broker.example.gov.uk/events']
    ])('accepts an address with %s', (_description, address) => {
      expect(problemsWith(requestFields.brokerAddress, address)).toEqual([])
    })

    test.each([
      ['a javascript: address', 'javascript:alert(1)'],
      ['an sftp address', 'sftp://files.example.gov.uk/events'],
      ['a scheme it doesn’t list', 'nats://broker.example.gov.uk'],
      ['no address at all', 'broker.example.gov.uk'],
      ['a space', 'amqps://broker.example.gov.uk/a b'],
      ['a user name and password', 'amqps://user:secret@broker.example.gov.uk'],
      ['a scheme in capitals', 'AMQPS://broker.example.gov.uk']
    ])('refuses %s as not a web address', (_description, address) => {
      expect(problemsWith(requestFields.brokerAddress, address)).toEqual([
        NOT_A_WEB_ADDRESS
      ])
    })
  })

  describe('a byte size (S18)', () => {
    test.each([
      ['0', 0],
      ['a size over 2 GB', 5_000_000_000],
      ['the largest whole number held exactly', Number.MAX_SAFE_INTEGER]
    ])('accepts %s', (_description, size) => {
      expect(problemsWith(requestFields.byteSize, size)).toEqual([])
    })

    test('refuses a negative size: "the byte size cannot be negative"', () => {
      expect(problemsWith(requestFields.byteSize, -1)).toEqual([
        NEGATIVE_BYTE_SIZE
      ])
    })

    test.each([
      ['a fraction', 2.5, 'number.integer'],
      ['text', '1024', 'number.base'],
      ['a number too large to hold exactly', 2 ** 53, 'number.unsafe']
    ])('refuses %s', (_description, size, type) => {
      expect(problemsWith(requestFields.byteSize, size)).toContain(type)
    })
  })
})

describe('#data asset search terms', () => {
  const { searchTerms } = requestFields

  test('are tidied: trimmed, with runs of white space made single', () => {
    expect(convertedValue(searchTerms, '  animal   deaths ')).toBe(
      'animal deaths'
    )
  })

  test('may be empty or blank, which finds every data asset', () => {
    expect(convertedValue(searchTerms, '')).toBe('')
    expect(convertedValue(searchTerms, '   ')).toBe('')
  })

  test('are too long at 101 characters, or more than 400 as sent', () => {
    expect(problemsWith(searchTerms, 'a'.repeat(101))).toEqual([
      SEARCH_TEXT_TOO_LONG
    ])
    expect(problemsWith(searchTerms, ' '.repeat(401))).toEqual([
      SEARCH_TEXT_TOO_LONG
    ])
  })
})

describe('#a member a change cannot remove', () => {
  const name = notRemovable(requestFields.name)

  test.each([
    ['empty text', ''],
    ['text that is empty once trimmed', '   '],
    ['null', null]
  ])('reports %s as missing', (_description, value) => {
    expect(problemsWith(name, value)).toEqual(['any.required'])
  })

  test('keeps the member’s other rules', () => {
    expect(problemsWith(name, 'N'.repeat(201))).toEqual(['string.max'])
    expect(problemsWith(name, 7)).toEqual(['string.base'])
    expect(convertedValue(name, '  Example Agency  ')).toBe('Example Agency')
  })

  test('reports a null linkage as missing', () => {
    const linkage = notRemovable(Joi.object({ id: Joi.string() }))

    expect(problemsWith(linkage, null)).toEqual(['any.required'])
    expect(problemsWith(linkage, 'text')).toEqual(['object.base'])
  })
})
