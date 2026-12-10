import {
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const ORGANISATIONS = Object.freeze({
  method: 'GET',
  path: '/v1/organisations'
})
const DATA_SERVICES = Object.freeze({
  method: 'GET',
  path: '/v1/data-services'
})
const KEYWORDS = Object.freeze({ method: 'GET', path: '/v1/keywords' })
const DEFRA = 'Department for Environment, Food and Rural Affairs'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

// The records the service adds at start-up (LDATSPR-68), read through the
// API as the UI will: the server starts with them left in place, and nothing
// else is added
describe('#the starting records, read through the API (LDATSPR-68)', () => {
  let server
  let send

  beforeAll(async () => {
    ;({ server } = await startDataAssetServer(
      {},
      { keepStartingRecords: true }
    ))
    send = sender(server)
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function read(operation, query, as = users.administrator) {
    const response = await send({
      ...operation,
      url: `${operation.path}${query}`,
      as
    })
    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, operation)
    return bodyOf(response)
  }

  test('Defra is the parent of Livestock Information Ltd and Digital, Data and Technology Services, and has none itself', async () => {
    const { data, meta } = await read(ORGANISATIONS, '')

    expect(meta.total).toBe(3)
    const byName = new Map(
      data.map((organisation) => [organisation.attributes.name, organisation])
    )
    const defra = byName.get(DEFRA)
    expect(defra.attributes).toEqual({
      name: DEFRA,
      abbreviatedName: 'Defra',
      websiteReference:
        'https://www.gov.uk/government/organisations/department-for-environment-food-rural-affairs'
    })
    expect(defra.relationships.parentOrganisation.data).toBeNull()
    expect(defra.relationships.organisationType.data.id).toBe(
      'GOVERNMENT_DEPARTMENT'
    )
    for (const [name, abbreviation, type] of [
      ['Livestock Information Ltd', 'LI', 'ARMS_LENGTH_BODY'],
      ['Digital, Data and Technology Services', 'DDTS', 'GOVERNMENT_DEPARTMENT']
    ]) {
      const child = byName.get(name)
      expect(child.attributes.abbreviatedName).toBe(abbreviation)
      expect(child.relationships.parentOrganisation.data).toEqual({
        type: 'organisations',
        id: defra.id
      })
      expect(child.relationships.organisationType.data.id).toBe(type)
    }
  })

  test('the Livestock Unique Identifier Service has a description and no endpoint', async () => {
    const { data } = await read(DATA_SERVICES, '')

    expect(data).toEqual([
      expect.objectContaining({
        type: 'dataServices',
        attributes: {
          titleName: 'Livestock Unique Identifier Service',
          description:
            'Gives access to the unique identifiers issued by Defra for each herd.'
        }
      })
    ])
    expect(data[0].attributes).not.toHaveProperty('endpointReference')
  })

  test('a seeded keyword can be found by the start of its name, in English or Welsh', async () => {
    const english = await read(KEYWORDS, '?filter[search]=Bov')
    const welsh = await read(KEYWORDS, '?filter[search]=gwar')

    expect(english.data.map(({ attributes }) => attributes)).toEqual([
      expect.objectContaining({ name: 'Bovine TB', languageCode: 'en' })
    ])
    expect(welsh.data.map(({ attributes }) => attributes)).toEqual([
      expect.objectContaining({ name: 'gwartheg', languageCode: 'cy' })
    ])
  })
})
