import { environmentRefusal, mongoUriRefusal, serverRefusal } from './guard.js'

// Made-up passwords and hosts only: none of them is real
describe('#local seed guard', () => {
  describe('the environment', () => {
    test('Seeding is allowed when ENVIRONMENT is local', () => {
      expect(environmentRefusal('local')).toBeNull()
    })

    test.each([
      ['missing', undefined],
      ['null', null],
      ['empty', ''],
      ['dev', 'dev'],
      ['test', 'test'],
      ['perf-test', 'perf-test'],
      ['ext-test', 'ext-test'],
      ['prod', 'prod'],
      ['upper case', 'LOCAL'],
      ['local with spaces', ' local '],
      ['local and more', 'local-dev']
    ])('Seeding is refused when ENVIRONMENT is %s', (_name, environment) => {
      expect(environmentRefusal(environment)).toMatch(/ENVIRONMENT/)
    })

    test('The refusal never repeats what ENVIRONMENT holds', () => {
      expect(environmentRefusal('prod-secret-name')).not.toMatch(
        /prod-secret-name/
      )
    })
  })

  describe('the MongoDB connection string', () => {
    test.each([
      [
        'the default for npm run dev',
        'mongodb://127.0.0.1:27017/?directConnection=true'
      ],
      ['localhost', 'mongodb://localhost:27017'],
      ['localhost with a slash', 'mongodb://localhost:27017/'],
      ['localhost without a port', 'mongodb://localhost'],
      ['the IPv6 loopback address', 'mongodb://[::1]:27017/'],
      ['the Compose MongoDB', 'mongodb://mongodb:27017/?replicaSet=rs0'],
      ['the test replica set', 'mongodb://127.0.0.1:51234/?replicaSet=testset'],
      [
        'a database name',
        'mongodb://localhost:27017/livestock-data-catalogue-backend'
      ],
      [
        'every allowed option',
        'mongodb://localhost:27017/?directConnection=true&replicaSet=rs0&retryWrites=true&w=majority&readPreference=primary&serverSelectionTimeoutMS=5000&connectTimeoutMS=5000'
      ]
    ])('Seeding is allowed for %s', (_name, uri) => {
      expect(mongoUriRefusal(uri)).toBeNull()
    })

    test.each([
      ['missing', undefined],
      ['empty', ''],
      ['another host', 'mongodb://db.example.com:27017/'],
      ['a CDP-style host', 'mongodb://mongodb.dev.example.internal:27017/'],
      [
        'a host name that starts with localhost',
        'mongodb://localhost.example.com:27017/'
      ],
      ['localhost and more', 'mongodb://localhostx:27017/'],
      ['localhost with a trailing dot', 'mongodb://localhost.:27017/'],
      [
        'an address that starts with 127.0.0.1',
        'mongodb://127.0.0.1.example.com:27017/'
      ],
      ['another loopback address', 'mongodb://127.0.0.2:27017/'],
      ['a host in capitals', 'mongodb://LOCALHOST:27017/'],
      ['a percent-encoded host', 'mongodb://%6cocalhost:27017/'],
      [
        'a user name and password',
        'mongodb://seed-user:not-a-real-password@localhost:27017/'
      ],
      ['a user name only', 'mongodb://seed-user@localhost:27017/'],
      [
        'credentials that hide another host',
        'mongodb://localhost:27017@db.example.com:27017/'
      ],
      ['an SRV record', 'mongodb+srv://localhost/'],
      ['an SRV record for another host', 'mongodb+srv://cluster.example.com/'],
      ['another scheme', 'https://localhost:27017/'],
      ['a scheme in capitals', 'MONGODB://localhost:27017/'],
      ['no scheme', 'localhost:27017'],
      [
        'a second host',
        'mongodb://localhost:27017,db.example.com:27017/?replicaSet=rs0'
      ],
      [
        'a second local host',
        'mongodb://localhost:27017,localhost:27018/?replicaSet=rs0'
      ],
      ['a port that is too long', 'mongodb://localhost:270170/'],
      ['a Unix socket', 'mongodb://%2Ftmp%2Fmongodb-27017.sock/'],
      [
        'a proxy that would reach another computer',
        'mongodb://localhost:27017/?proxyHost=proxy.example.com&proxyPort=1080'
      ],
      [
        'a proxy option in another case',
        'mongodb://localhost:27017/?ProxyHost=proxy.example.com'
      ],
      ['a load balancer', 'mongodb://localhost:27017/?loadBalanced=true'],
      [
        'credentials as options',
        'mongodb://localhost:27017/?authMechanism=MONGODB-AWS'
      ],
      ['a fragment', 'mongodb://localhost:27017/#db.example.com'],
      ['a path with more in it', 'mongodb://localhost:27017/one/two'],
      ['white space', 'mongodb://localhost:27017/ '],
      ['a new line', 'mongodb://localhost:27017/\nmongodb://db.example.com/'],
      ['not text', 27017]
    ])('Seeding is refused for %s', (_name, uri) => {
      expect(mongoUriRefusal(uri)).toMatch(/MONGO_URI/)
    })

    test('The refusal never repeats the connection string or its password', () => {
      const refusal = mongoUriRefusal(
        'mongodb://seed-user:not-a-real-password@db.example.com:27017/'
      )

      expect(refusal).not.toMatch(/not-a-real-password/)
      expect(refusal).not.toMatch(/seed-user/)
      expect(refusal).not.toMatch(/db\.example\.com/)
    })
  })

  describe('the MongoDB server', () => {
    test.each([
      [
        'the Compose replica set',
        { setName: 'rs0', hosts: ['mongodb:27017'], me: 'mongodb:27017' }
      ],
      [
        'a member named without its port',
        { setName: 'rs0', hosts: ['localhost'] }
      ],
      [
        'a local replica set',
        {
          setName: 'testset',
          hosts: ['127.0.0.1:51234', 'localhost:51235'],
          passives: ['[::1]:51236'],
          arbiters: ['localhost:51237'],
          me: '127.0.0.1:51234'
        }
      ]
    ])('Seeding is allowed on %s', (_name, hello) => {
      expect(serverRefusal(hello)).toBeNull()
    })

    test.each([
      [
        'a replica set member on another computer',
        { setName: 'rs0', hosts: ['localhost:27017', 'db.example.com:27017'] }
      ],
      [
        'a tunnel to another replica set',
        {
          setName: 'rs0',
          hosts: ['db.example.com:27017'],
          me: 'db.example.com:27017'
        }
      ],
      [
        'a passive member on another computer',
        {
          setName: 'rs0',
          hosts: ['localhost:27017'],
          passives: ['db.example.com:27017']
        }
      ],
      [
        'an arbiter on another computer',
        {
          setName: 'rs0',
          hosts: ['localhost:27017'],
          arbiters: ['db.example.com:27017']
        }
      ],
      [
        'a server that names itself as another computer',
        {
          setName: 'rs0',
          hosts: ['localhost:27017'],
          me: 'db.example.com:27017'
        }
      ],
      [
        'a host name that starts with localhost',
        { setName: 'rs0', hosts: ['localhost.example.com:27017'] }
      ],
      ['a server that names no members', { isWritablePrimary: true }],
      ['an empty answer', {}],
      ['a sharded cluster', { msg: 'isdbgrid' }]
    ])('Seeding is refused on %s', (_name, hello) => {
      expect(serverRefusal(hello)).toMatch(/MongoDB/)
    })

    test('The refusal never repeats the server names', () => {
      expect(
        serverRefusal({ setName: 'rs0', hosts: ['db.example.com:27017'] })
      ).not.toMatch(/db\.example\.com/)
    })
  })
})
