# livestock-data-catalogue-backend

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_livestock-data-catalogue-backend&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_livestock-data-catalogue-backend&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_livestock-data-catalogue-backend&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend)

The Livestock Data Catalogue's backend: the REST API the catalogue's frontend, `livestock-data-catalogue-ui`, calls from its server side to find, read and manage the catalogue's data assets. It runs on Defra's Core Delivery Platform (CDP), with MongoDB. It was created from CDP's Node.js backend template.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Local development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Testing](#testing)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Update dependencies](#update-dependencies)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [API](#api)
  - [OpenAPI document](#openapi-document)
  - [Architecture decision records](#architecture-decision-records)
  - [Glossary](#glossary)
  - [Linting the OpenAPI document](#linting-the-openapi-document)
  - [Contract tests](#contract-tests)
- [API endpoints](#api-endpoints)
- [How every route behaves](#how-every-route-behaves)
  - [JSON:API requests and responses](#jsonapi-requests-and-responses)
  - [Errors](#errors)
  - [Lists in pages](#lists-in-pages)
  - [Changes: ETag and If-Match](#changes-etag-and-if-match)
  - [Security headers](#security-headers)
  - [Rate limits](#rate-limits)
  - [Logging](#logging)
  - [Start-up checks](#start-up-checks)
- [Data](#data)
  - [Collections](#collections)
  - [How the database is set up](#how-the-database-is-set-up)
  - [Seeded values](#seeded-values)
  - [Writing to the database](#writing-to-the-database)
  - [If MongoDB refuses validators or transactions](#if-mongodb-refuses-validators-or-transactions)
  - [Changing the data model, and rolling back](#changing-the-data-model-and-rolling-back)
- [Configuration](#configuration)
- [Authentication](#authentication)
  - [What the service checks](#what-the-service-checks)
  - [Roles](#roles)
  - [Environment variables](#environment-variables)
  - [App Registration settings](#app-registration-settings)
  - [Running locally](#running-locally)
  - [Calling Entra through the CDP proxy](#calling-entra-through-the-cdp-proxy)
- [Development helpers](#development-helpers)
  - [MongoDB Locks](#mongodb-locks)
  - [Proxy](#proxy)
- [Docker](#docker)
  - [Development image](#development-image)
  - [Production image](#production-image)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Requirements

### Node.js

Please install [Node.js](http://nodejs.org/) `>= v24` and [npm](https://nodejs.org/) `>= v11`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd livestock-data-catalogue-backend
nvm use
```

## Local development

### Setup

Install application dependencies:

```bash
npm install
```

### Git hooks

Install git hooks (optional)

```bash
npm run git:hooks
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

`npm run dev` sets `ENVIRONMENT=local`. It connects to MongoDB at `mongodb://127.0.0.1:27017/?directConnection=true` unless `MONGO_URI` is set, so start MongoDB first, for example with `docker compose up -d mongodb` (see [Docker Compose](#docker-compose)).

### Testing

To test the application run:

```bash
npm run test
```

The tests start MongoDB 7.0.28 as a single-node replica set, once for the whole run (`.vite/mongo-memory-server.js`), so code can use transactions as it can on CDP. Coverage must stay at 90% or more for statements, branches, functions and lines: `vitest.config.js` fails the run otherwise. Test-signed Entra ID tokens and the OpenAPI checks are in `test/helpers/`. Every test file shares the replica set, so each one cleans up after itself: database tests use a database of their own from `test/helpers/test-database.js` and drop it when they finish.

### Production

To mimic the application running in `production` mode locally run `npm start`, with `ENVIRONMENT` set to a CDP
environment's name such as `dev`, and the Entra ID settings (see [Environment variables](#environment-variables)).
`ENVIRONMENT=local` is refused in production mode, so a CDP environment can't skip the [start-up checks](#start-up-checks).

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json).
To view them in your command line run:

```bash
npm run
```

### Update dependencies

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

`package.json` has an `overrides` entry that makes `hapi-pulse` use the same `joi` version as this service, because no `hapi-pulse` release accepts the newer `joi`. When you update `joi` or `hapi-pulse`, check that `hapi-pulse` still starts (the server tests do this). Remove the override when a `hapi-pulse` release accepts this service's `joi` version.

A second `overrides` entry pins the `cross-spawn` that `eslint` uses to 7.1.0. Remove it on or after 5 December 2026, when 7.1.0 is older than the 7-day `min-release-age`: delete the entry, run `npm install`, check that `package-lock.json` still has `cross-spawn` 7.1.0 or later, and review any newer version it picks (no install or `prepare` scripts).

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## API

### OpenAPI document

The catalogue API's contract is the OpenAPI 3.1 document [openapi/openapi.yaml](./openapi/openapi.yaml). It describes every Phase 1 operation: its address, the catalogue roles that can call it, its parameters, request and response bodies with examples, and every status and error code it can return. Its introduction explains the conventions:

- bodies are [JSON:API 1.1](https://jsonapi.org/format/), with the media type `application/vnd.api+json`
- addresses start with `/v1`, except `GET /health`
- every request except `GET /health` needs a Microsoft Entra ID access token and a catalogue role (`CatalogueUser`, `DataSteward` or `Administrator`)
- every PATCH and DELETE, and every POST inside a data asset, sends `If-Match` with the `ETag` from the last read, and everything under a data asset's address shares the data asset's `ETag`
- custom keys: `x-roles` (the roles that can succeed), `x-route-roles` (where the route admits more roles, so the handler can return its own 403 code), `x-requires-manager`, `x-material` (members whose change sends a published data asset back to Draft) and `x-error-codes`

The document is written before the code. To change the API, change the document first, in the same pull request as the code. The routes are built from it in later pull requests: until then, the service answers only the routes in [API endpoints](#api-endpoints).

### Architecture decision records

The decisions behind the API are recorded in [docs/adr](./docs/adr). They're proposed until the team agrees the backend plan's decisions:

| ADR                                                    | Decision                                                                      | Status   |
| :----------------------------------------------------- | :---------------------------------------------------------------------------- | :------- |
| [0001](./docs/adr/0001-use-json-api.md)                | Use JSON:API, with `/v1` addresses, and write the OpenAPI document first      | Proposed |
| [0002](./docs/adr/0002-link-records-by-internal-id.md) | Link records by internal ID, so renames keep their links                      | Proposed |
| [0003](./docs/adr/0003-optimistic-concurrency.md)      | Optimistic concurrency with `ETag` and `If-Match`, with a shared entity tag   | Proposed |
| [0004](./docs/adr/0004-change-history-and-audit.md)    | Keep a change history for the history page, and send audit events for the SOC | Proposed |
| [0005](./docs/adr/0005-read-people-from-entra-id.md)   | Read people's names from Microsoft Entra ID through Microsoft Graph           | Proposed |
| [0006](./docs/adr/0006-forward-the-users-token.md)     | Forward the signed-in user's access token, and check it was issued to the UI  | Proposed |

### Glossary

[docs/glossary.md](./docs/glossary.md) gives the domain's words one meaning each, from the Phase 1 logical data model: data asset, distribution, governance assignment, material change and the rest. Code and the OpenAPI document use these words with these meanings.

### Linting the OpenAPI document

Lint the document with [Redocly CLI](https://redocly.com/docs/cli/):

```bash
npm run lint:openapi
```

It must report no errors and no warnings. The pre-commit hook and the pull request check run it too.

- [redocly.yaml](./redocly.yaml) uses Redocly's recommended ruleset in its strict form, which raises every warning to an error. It adds 2 rules of ours: every operation must list its roles in `x-roles`, and only `GET /health` may set its own `security`.
- Redocly's usage data collection is turned off, in `redocly.yaml` and by the `REDOCLY_TELEMETRY=off` the script sets.
- [.redocly.lint-ignore.yaml](./.redocly.lint-ignore.yaml) lists each single place where a rule is knowingly not met, with the reason. Don't add to it to hide a problem: fix the document.

### Contract tests

Tests hold the service to the document:

- [src/routes/openapi-contract.test.js](./src/routes/openapi-contract.test.js) fails if Hapi registers a route the document doesn't have, or the document has an operation that isn't registered. Operations later pull requests build are on its `NOT_BUILT_YET` list, grouped by pull request. When you build a route, remove its operation from the list: the test fails if a listed operation is registered. The list is empty once every Phase 1 route is built. It also checks each route admits exactly the roles its operation lists in `x-route-roles` or `x-roles`.
- `expectResponseToMatchOpenApi(response, { method, path })` in [test/helpers/openapi.js](./test/helpers/openapi.js) checks a response's status, media type and body against the operation's documented response, and that each error code is in its `x-error-codes`. Use it in every route test. `expectErrorToMatchOpenApi(response, 'NotFound')` does the same for an error that belongs to no operation.
- [src/routes/authorisation.test.js](./src/routes/authorisation.test.js) takes every route from Hapi's route table and checks it refuses a request with no token (401), and a user with no catalogue role or only `DataOwner` (403).

## API endpoints

| Endpoint                                       | Description                                                                        | Authentication                                     |
| :--------------------------------------------- | :--------------------------------------------------------------------------------- | :------------------------------------------------- |
| `GET: /health`                                 | Health, answered as plain JSON                                                     | None (CDP health check)                            |
| `GET: /v1/me`                                  | The signed-in user's Entra Object ID and catalogue roles                           | Entra ID access token and any catalogue role       |
| `GET: /v1/{reference list}`                    | Every value in one of the 16 reference lists below                                 | Entra ID access token and any catalogue role       |
| `POST: /v1/{reference list}`                   | Add a value to one of the 13 reference lists held in the database (not code lists) | Entra ID access token and the `Administrator` role |
| `GET: /v1/organisations`                       | A page of organisations, by name                                                   | Entra ID access token and any catalogue role       |
| `POST: /v1/organisations`                      | Create an organisation                                                             | Entra ID access token and the `Administrator` role |
| `GET: /v1/organisations/{organisationId}`      | One organisation                                                                   | Entra ID access token and any catalogue role       |
| `PATCH: /v1/organisations/{organisationId}`    | Rename an organisation, or change its details, type or parent                      | Entra ID access token and the `Administrator` role |
| `GET: /v1/delivery-groups`                     | A page of delivery groups, by name                                                 | Entra ID access token and any catalogue role       |
| `POST: /v1/delivery-groups`                    | Create a delivery group in an organisation                                         | Entra ID access token and the `Administrator` role |
| `GET: /v1/delivery-groups/{deliveryGroupId}`   | One delivery group                                                                 | Entra ID access token and any catalogue role       |
| `PATCH: /v1/delivery-groups/{deliveryGroupId}` | Rename a delivery group, or change its description                                 | Entra ID access token and the `Administrator` role |

`GET /v1/me` tells the frontend which catalogue roles the user has, so it can decide what to show: with two App Registrations, the frontend's own sign-in token has no roles. It never returns the user's name or email address. Every route still checks the roles itself.

### Reference data

[src/routes/v1/reference-data.js](./src/routes/v1/reference-data.js) serves the reference lists that give every code its name.

| Lists                                                                                                                                                                                                                                                                                                                                                     | Read                            | Add a value                                                        |
| :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------ | :----------------------------------------------------------------- |
| 13 held in the database: `/v1/organisation-types`, `/v1/data-asset-types`, `/v1/domains`, `/v1/data-asset-lifecycle-states`, `/v1/publication-states`, `/v1/categories`, `/v1/jurisdictions`, `/v1/data-asset-governance-roles`, `/v1/distribution-types`, `/v1/access-methods`, `/v1/distribution-formats`, `/v1/authentication-methods`, `/v1/licences` | By name, A to Z ignoring case   | `POST`, catalogue administrators only, rate-limited as a change    |
| 3 code lists held in code: `/v1/update-frequencies`, `/v1/relationship-types`, `/v1/security-classifications`                                                                                                                                                                                                                                             | In the order their stories give | Never: a new release changes them, and `POST` gets 404 `NOT_FOUND` |

- Each value is a resource whose `id` is its code, with no address of its own, so no `links.self` and no `Location` header on a 201. Values in the database also carry `meta.systemCreatedDateTime`.
- List responses are sent with `Cache-Control: public, max-age=300`, because they change rarely, are the same for everyone and hold nothing personal, and with `Vary: Authorization`, so a shared cache never gives one to a request without a token. They're the only responses that are cacheable: their errors, and a 201 from adding a value, are `no-store`.
- A list sends at most 1,000 values. Lists hold tens, so if one ever reaches that, a warning names it.
- Each value added logs one line (`Reference value added`) with the list and the code, never the name or description. Who added it is saved with the value (`systemCreatedByUserId`), but not logged: a user's Entra Object ID goes in security events only (BQ25). The audit event for the Security Operations Centre comes with the audit plugin.
- A new value's code is unique exactly as typed (409 `CODE_IN_USE`) and its name ignoring case (409 `NAME_IN_USE`); both errors come back when both are in use. Codes are capital letters and digits joined by `_` or `-`, at most 50 characters. Names are trimmed and normalised to Unicode NFC, at most 200 characters.
- A new data asset type can't be a delivery mechanism (API, EVENT_STREAM, FILE or DATABASE_VIEW): 422 `DELIVERY_MECHANISM_NOT_A_TYPE`, because they belong to distribution types (S08).
- Vocabulary, jurisdiction and licence references must be `https` or `http` addresses, at most 2,048 characters, else 400 `INVALID_URI` (BQ24).
- New publication states and governance roles can be added, as the stories allow, but have no behaviour until a story gives them some (BQ12).
- Values are never changed or removed in Phase 1.

### Organisations

[src/routes/v1/organisations.js](./src/routes/v1/organisations.js) serves the organisations that own data assets, employ the people who govern them and act as Data Custodians (S01, S02). Everyone with a catalogue role can list and read them. Only a catalogue administrator can create and change them, rate-limited as a change. They're never deleted in Phase 1, so there's no `DELETE`.

- An organisation has a `name` (needed), an `abbreviatedName`, a `description` and a `websiteReference`, and the relationships `organisationType` (needed) and `parentOrganisation`. Its `meta` has its system attributes, and its `ETag` is its revision.
- Names are unique ignoring case, also on a rename (409 `NAME_IN_USE`). The unique index decides when 2 saves of the same name happen at once.
- The type must be in `/v1/organisation-types` (404 `UNKNOWN_CODE`: `"CHARITY" is not a recognised Organisation Type`). The parent must be an organisation that exists: a linkage `id` that isn't a UUID counts as one that doesn't (404 `UNKNOWN_PARENT_ORGANISATION`).
- An organisation can't be its own ancestor (422 `CIRCULAR_HIERARCHY`). The check reads the whole hierarchy, up to 10,000 organisations, and refuses a change it can't check. A change of parent takes the `organisation-hierarchy` lock in `mongo-locks` for its check and its write, in one transaction where MongoDB runs them, so 2 changes at once can't each pass the check and together make a cycle. A change waits up to 5 seconds for the lock, then fails with 500 `UNEXPECTED`, logged with the error type `LockUnavailableError` and code `ERR_LOCK_UNAVAILABLE` (a hierarchy too large to check logs `HierarchyTooLargeError` and `ERR_HIERARCHY_TOO_LARGE`). Other changes don't take the lock.
- A website reference must be an `https` or `http` address, at most 2,048 characters (400 `INVALID_URI`, BQ24).
- `PATCH` sends only the members to change. `null` removes an optional attribute or the parent. The name and type can't be removed: `null`, or a blank name, gets 400 `REQUIRED`. Saving the values it already has changes nothing, and keeps the revision.
- A `PATCH` is checked in this order: the body's shape (400, by Hapi before the handler runs, so a malformed body gets 400 even without `If-Match`), the organisation exists (404), its revision (428 or 412), the body's `type` and `id` (409 `ID_MISMATCH`), whether it changes anything (if not, 200 with the organisation as it is, D40), the type and parent exist (404), the name (409), then the hierarchy (422). The rules (section 5) check "no change" after the references, names and hierarchy; checking it first gives the same answer, because saved values were valid when saved and organisations are never deleted.
- Data assets, people, delivery groups and child organisations link to an organisation by its internal ID, so a rename keeps every link.
- Each organisation created or changed logs one line (`Organisation created` or `Organisation changed`, both with ECS `event.type` `change`, told apart by `event.action`) with its ID, never its name or what was typed. Who created and last changed it are saved with it (`systemCreatedByUserId` and `systemUpdatedByUserId`), but not logged or returned. The audit event for the Security Operations Centre comes with the audit plugin.

### Delivery groups

[src/routes/v1/delivery-groups.js](./src/routes/v1/delivery-groups.js) serves the delivery groups that support data assets, each within an organisation (S04). Everyone with a catalogue role can list and read them. Only a catalogue administrator can create them and change them, rate-limited as a change. They're never deleted in Phase 1, so there's no `DELETE`.

- A delivery group has a `name` (needed) and a `description`, and the relationship `organisation` (needed to create one). Its `meta` has its system attributes, and its `ETag` is its revision.
- Names are unique ignoring case, across every organisation, also on a rename (409 `NAME_IN_USE`). The unique index decides when 2 saves of the same name happen at once.
- The organisation must exist: a linkage `id` that isn't a UUID counts as one that doesn't (404 `UNKNOWN_ORGANISATION`: "the Organisation does not exist"). It's checked before the name, as the rules order them. An organisation can have any number of delivery groups, or none.
- `PATCH` sends only the members to change. `null` removes the description. The name can't be removed: `null`, or a blank name, gets 400 `REQUIRED`. The organisation never changes: a change that sends it, even unchanged, gets 403 `READ_ONLY`. Saving the values it already has changes nothing, and keeps the revision (D40).
- A `PATCH` is checked in this order: the body's shape (400, by Hapi), the delivery group exists (404), its revision (428 or 412), the body's `type` and `id` (409 `ID_MISMATCH`), the organisation not sent (403 `READ_ONLY`), whether it changes anything (if not, 200 with the delivery group as it is), then the name (409).
- Data assets link to a delivery group by its internal ID, so a rename keeps every link (S07).
- Each delivery group created or changed logs one line (`Delivery group created` or `Delivery group changed`) with its ID in `deliveryGroup.id`, never its name or what was typed. Who created and last changed it are saved with it, but not logged or returned. The audit event comes with the audit plugin.

## How every route behaves

These apply to every route except `GET /health`, without each route doing anything.

### JSON:API requests and responses

[src/plugins/json-api.js](./src/plugins/json-api.js) applies [JSON:API 1.1's content negotiation](https://jsonapi.org/format/#content-negotiation):

- a request with a body must send `Content-Type: application/vnd.api+json`, with no media type parameter other than `profile`, or it gets 415 `UNSUPPORTED_MEDIA_TYPE`
- an `Accept` header must allow `application/vnd.api+json` with no media type parameters (`*/*` does), or the request gets 406 `NOT_ACCEPTABLE`
- every response is sent as `application/vnd.api+json`, with `Cache-Control: no-store`. A route that needs another value (such as the reference lists' `public, max-age=300`) sets the header itself with `h.response(…).header('cache-control', …)`: a route's `cache` option and `response.ttl()` have no effect
- a request body is at most 64 KB (413 `TOO_LARGE`)
- a route accepts no query parameters unless its Joi schema lists them: anything else gets 400 `INVALID_QUERY_PARAMETER`. Hapi's default flat query parser is kept, so `filter[a][b]=x` is one parameter called `filter[a][b]`, never an object. Never add `qs` or a custom `query.parser`

### Errors

Every error, including Hapi's own (such as 404 for an address that doesn't exist, or a method an address doesn't support), is sent as JSON:API error objects with a stable `code` from [src/json-api/errors.js](./src/json-api/errors.js), and nothing about the service's internals: no stack trace or message. A 401 has no `code` and gives no reason. Validation failures report each problem, up to 50, with the query parameter (`source.parameter`) or body member (`source.pointer`) at fault, but never the value sent. A name is only sent back when it's at most 100 printable ASCII characters.

To answer with a specific error, throw `jsonApiError([errorObject('CODE', { source })])`. Add a new code to `errors.js`, and to the OpenAPI document first.

### Request bodies

A route that creates a resource validates its body with `newResourceDocument(attributes, relationships)` from [src/json-api/new-resource.js](./src/json-api/new-resource.js), built from the Joi fields in [src/json-api/request-fields.js](./src/json-api/request-fields.js) and `toOneRelationship` in [src/json-api/relationships.js](./src/json-api/relationships.js), then calls `attributesOfNewResource(payload, type)`, or `newResourceContent(payload, type)` for its attributes and relationships. A route that changes one (PATCH) uses `changedResourceDocument({ attributes, relationships })` and `changeContent(payload, { type, id })` from [src/json-api/changed-resource.js](./src/json-api/changed-resource.js):

- an unknown member, anywhere in the document, gets 400 `UNKNOWN_MEMBER`: it's never ignored
- a missing required member gets 400 `REQUIRED`; text that's too long 400 `TOO_LONG`; a value of the wrong type or format 400 `INVALID_FORMAT`; and an address that isn't an `https` or `http` web address 400 `INVALID_URI`
- a `type` that isn't the address's gets 409 `ID_MISMATCH`, and then a client-generated `id` 403 `READ_ONLY`, because the service sets every ID
- on a change, a `type` or `id` that isn't the address's gets 409 `ID_MISMATCH`. `null` removes an optional member. A member wrapped in `notRemovable(…)`, such as a name, gets 400 `REQUIRED` for `null` or blank text, rather than being taken as not sent
- a to-one relationship's linkage of another type gets 400 `INVALID_FORMAT`

Text is trimmed and normalised to Unicode NFC, and text that's empty once trimmed counts as not sent: a required member is then missing, and an optional one is left out. Text refuses characters a person can't see, or that change how the text around them is shown, because they could hide text, make one value look like another or show it reversed (400 `INVALID_FORMAT`): control characters, format characters (Unicode `Cf`: zero-width, direction and tag characters), lone surrogates, private-use characters, line and paragraph separators, and characters Unicode says are drawn as nothing (`Default_Ignorable_Code_Point`, which includes blank fillers and variation selectors). Only longer text (`requestFields.text`) may hold line breaks, each kept as a new line. Codes are kept exactly as sent.

### Lists in pages

A list that's paged accepts `page[number]` (from 1) and `page[size]` (1 to 100, 10 by default), with the Joi rules in `pageQueryParameters` from [src/json-api/pages.js](./src/json-api/pages.js). Anything else gets 400 `INVALID_QUERY_PARAMETER`. `pageLinksAndMeta` gives the `links` (`self`, `first`, `prev`, `next` and `last`) and `meta` (`total`, and `page` with `number`, `size` and `totalPages`). A page past the last has no items, still gives the total, and its `prev` link is the last page.

### Changes: ETag and If-Match

[src/json-api/entity-tags.js](./src/json-api/entity-tags.js) applies [ADR 0003](./docs/adr/0003-optimistic-concurrency.md). A resource that can change is sent with its revision as a strong `ETag`, such as `"7"` (`withEntityTag`). A change must send exactly that value in `If-Match` (`matchingRevision`): without it, 428 `REVISION_REQUIRED`; with anything else, including `*`, a weak tag or a list of tags, or if someone else saved first, 412 `REVISION_MISMATCH`, logged as a security event. A read with the current `ETag` in `If-None-Match` gets 304 with no body.

`changesToRecord` in [src/domain/changes.js](./src/domain/changes.js) works out what a change sets and removes, given the members that can be removed, and `changesAnything` whether it changes anything: saving the values a record already has changes nothing and keeps its revision (D40). A resource's `meta` is `systemMeta(record)`, and its attributes `shownAttributes(record, names)`, from [src/json-api/resources.js](./src/json-api/resources.js).

### Security headers

Every response, errors included, has:

| Header                      | Value                                                            |
| :-------------------------- | :--------------------------------------------------------------- |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`                            |
| `X-Content-Type-Options`    | `nosniff`                                                        |
| `X-Frame-Options`           | `DENY`                                                           |
| `X-XSS-Protection`          | `0` (OWASP advises turning the filter off)                       |
| `Content-Security-Policy`   | `default-src 'none'; frame-ancestors 'none'`                     |
| `Cache-Control`             | `no-store`, except a reference list's 200: `public, max-age=300` |

No header reveals the software or its version, and there are no CORS headers, because browsers never call the API.

### Rate limits

[src/plugins/rate-limit.js](./src/plugins/rate-limit.js) limits how many requests each user (by Entra Object ID) can make in a minute, on each instance, for the routes that name a limit:

```javascript
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'

// in a route's options
plugins: rateLimitedAs(rateLimitKinds.searches)
```

| Kind             | Limit a minute                   | For                                               |
| :--------------- | :------------------------------- | :------------------------------------------------ |
| `searches`       | `RATE_LIMIT_SEARCHES_PER_MINUTE` | Data asset and keyword searches                   |
| `peopleSearches` | `RATE_LIMIT_SEARCHES_PER_MINUTE` | People and directory searches, counted separately |
| `changes`        | `RATE_LIMIT_CHANGES_PER_MINUTE`  | Every change                                      |

Every route that changes data (any method other than GET, HEAD or OPTIONS) must name a kind. Over the limit, the user gets 429 `TOO_MANY_REQUESTS` with `Retry-After`, and a security event is logged. Counts are held in memory for the current minute only, for at most 10,000 users and kinds at once. With more than one instance, each counts on its own.

### Logging

- Each request is logged once, with the method, the route's path template (such as `/v1/data-assets/{dataAssetIdentifier}`), the status and the time taken. The address and its query string are never logged: search words go in query strings. `GET /health` isn't logged.
- Security events are logged at `warn` with a reason code in `event.reason` and, once a token has been accepted, the user's Entra Object ID in `user.id`, never their name or email address: every 403, with its error code (such as `FORBIDDEN`), a request that fails validation (`ERR_VALIDATION_FAILED`, with up to 10 failing paths and Joi's error types, never the value sent, and never the name of an unknown member or query parameter), a change against an old revision (`ERR_REVISION_MISMATCH`) and a rate limit reached (`ERR_RATE_LIMIT_REACHED`). Refused tokens are described under [Authentication](#authentication).
- An unexpected error is logged once at `error` with its type, code and call stack, never its message, which can hold values from the request or the database. Hapi's own plain-text debug output to stderr is off. The same goes for a failure to start, logged at `fatal`, and an unhandled promise rejection: the process prints only a generic message to stderr.
- `trace.id` is CDP's request ID, from the `x-cdp-request-id` header. It's only logged when it's 1 to 64 letters, digits, `_` or `-`, so a caller can't put other text in the logs.
- Log objects are built from fixed fields. Never spread request data into a log call: CDP sends any line whose `log.level` is `audit` to the audit stream, so a request must never be able to set a field.
- A record created or changed through the API logs one line at `info` with `logRecordSaved` ([src/common/helpers/logging/record-saved.js](./src/common/helpers/logging/record-saved.js)): ECS `event.category` `database`, `event.type` `change`, an `event.action` such as `organisation-created`, and only the record's internal ID, such as `organisation.id`. Never its name, what was typed or who saved it.
- The redaction list has no environment variable, so a setting can't turn redaction off. A test fails if one is added.

### Start-up checks

The service refuses to start:

- without `ENVIRONMENT`, or with `ENVIRONMENT=local` when `NODE_ENV` is `production`
- outside `ENVIRONMENT=local`, unless `NODE_ENV` is `production`, `LOG_FORMAT` is `ecs`, `LOG_ENABLED` isn't `false`, `LOG_LEVEL` is `warn`, `info`, `debug` or `trace` (so security events are kept), and `CDP_AUDIT_ENABLED` isn't `false`
- when `NODE_ENV` is `production` and any Entra ID setting is missing
- if any route other than `GET /health` doesn't need a Microsoft Entra ID token (the `entra-id` strategy, auth mode `required`, never `try`, `optional` or `auth: false`), names neither a catalogue role nor the [`everyone` marker](#roles), or answers plain JSON. A scope that only forbids roles, or that admits `DataOwner`, doesn't count
- if a route that changes data (any method other than GET, HEAD or OPTIONS) names no [rate limit](#rate-limits), or any route names one that doesn't exist
- if the [database can't be set up](#how-the-database-is-set-up), including when another instance keeps the set-up lock for more than about 2 minutes

## Data

The service owns one MongoDB database, `livestock-data-catalogue-backend` (`MONGO_DATABASE`), which no other service reads or writes. The design is the backend plan's data model (`Plans/Backend/BACKEND-DATA-MODEL.md`, sections 1 to 7, in the project's planning documents, which aren't in a public repository yet). The code in [src/database](./src/database) and [src/reference-data](./src/reference-data) is the reviewed source of truth for what's created.

### Collections

| Kind                  | Collections                                                                                                                                                                                                                                                    | Written by                                                  |
| :-------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------- |
| 7 core                | `dataAssets` (with its distributions, governance assignments, custodians and relationships embedded), `organisations`, `people`, `deliveryGroups`, `dataServices`, `informationAssets`, `keywords`                                                             | Data stewards and catalogue administrators, through the API |
| 13 reference lists    | `organisationTypes`, `dataAssetTypes`, `domains`, `dataAssetLifecycleStates`, `publicationStates`, `categories`, `jurisdictions`, `dataAssetGovernanceRoles`, `distributionTypes`, `accessMethods`, `distributionFormats`, `authenticationMethods`, `licences` | Seeded at start-up. Catalogue administrators add values     |
| 2 support             | `dataAssetChanges` (the change history), `identifierSequences` (the last data asset identifier issued)                                                                                                                                                         | The service                                                 |
| From the CDP template | `mongo-locks`                                                                                                                                                                                                                                                  | `mongo-locks`                                               |

- **Names:** collections are plural camelCase, fields camelCase, and every index is named `idx_<collection>_<field>[_<field>]` ([src/database/indexes.js](./src/database/indexes.js)).
- **IDs:** every document's `_id` is a version 4 UUID from `crypto.randomUUID`, stored as a BSON UUID. Records link to each other by `_id` (`organisationId`), and to reference values by code (`domainCode`).
- **Dates:** business dates are stored at 00:00 UTC on their day and shown as `YYYY-MM-DD`. "Today" is the date in London.
- **People:** only each person's Microsoft Entra Object ID and organisation are stored, never a name or email address.
- **Code lists:** update frequency, relationship type and security classification have no collection. They're in [src/reference-data/code-lists.js](./src/reference-data/code-lists.js), and only a new release changes them.

### How the database is set up

Every time the service starts, before it listens for requests, [src/database/set-up.js](./src/database/set-up.js):

1. takes the `catalogue-database-set-up` lock in `mongo-locks`, so only one instance sets up at a time. Another instance waits for it, for about 2 minutes at most, then fails to start
2. creates any missing collection with its `$jsonSchema` validator (`validationLevel: strict`, `validationAction: error`), and runs `collMod` on any whose validator differs from the code
3. creates the named indexes. Names that must be unique ignoring case (titles, names and reference value names) use a collation index with `{ locale: 'en', strength: 2 }`
4. seeds the reference lists and the identifier sequence
5. frees the lock. If it can't, it logs a warning, and the lock expires on its own

Each step can run again safely: a second start changes nothing. The validators are a second line of defence behind the API's validation: they check each field's type, required fields, unknown fields (also inside embedded documents), the identifier and code patterns, the code lists, lengths and list limits. `GET /health` never touches the database.

### Seeded values

- The 13 reference lists start with the values the Phase 1 stories give ([src/reference-data/reference-values.js](./src/reference-data/reference-values.js)). Several are proposed, and the data architect confirms them before production. Avro and Hard Copy have no media type.
- Seeding only adds a value whose code is missing, created by `system`. It never changes or removes a value, so values a catalogue administrator added survive. If an administrator already used a starting value's name with another code, that starting value is left out and a warning names it.
- The `dataAssetIdentifier` sequence starts at -1, so the first data asset is DA11111. It's never reset.
- Made-up catalogue data for local development isn't seeded here: it comes later, with its own script.

### Writing to the database

Routes reach MongoDB only through repositories ([src/repositories](./src/repositories)). Apart from the start-up set-up in [src/database](./src/database), nothing else queries it. The repositories share these helpers:

- `queryOptions` adds `maxTimeMS` from `MONGO_QUERY_TIMEOUT_MILLISECONDS` to every query, and `caseInsensitiveQueryOptions` and `sortedByTitleOptions` add the case-insensitive collation, so uniqueness checks and sorts by title or name use their index. `primaryQueryOptions` reads from the primary: a change reads the record it checks its revision against this way (`findOrganisation` and `findDeliveryGroup` with `{ forChange: true }`), so a secondary that's behind can't give an old revision or miss a record just added
- `updateAtRevision` saves a change only at the revision the user last read (`systemRevisionNumber`), and says whether the record was updated, not found or changed by someone else. It refuses an ID that isn't a BSON UUID, a revision that isn't a whole number, any update operator other than `$set`, `$unset`, `$inc`, `$push`, `$pull` and `$addToSet`, and any change to `_id` or the audit and revision attributes (`systemCreated…`, `systemUpdated…` and `systemRevisionNumber`)
- `createdAttributes` and `createdAndUpdatedAttributes` set the system attributes on new records
- `readPageByName` reads a page of a collection by a name or title, A to Z ignoring case, with how many records there are, and doesn't ask MongoDB for a page past the last. `shownFieldsProjection` and `onlyShownFields` read and give back only the fields the API shows, never who created or changed a record
- `listReferenceValues` and `addReferenceValue` read and add reference values, and `referenceValueExists` checks a code is in its list. They accept only a reference collection, and only that list's fields as text. A value whose code or name is in use isn't added, and the result says which, or both
- [src/repositories/organisations.js](./src/repositories/organisations.js) lists, reads, adds and changes organisations, checks a name is in use ignoring case, and reads the hierarchy. It accepts only an organisation's own fields, as text, and a parent's internal ID, and gives back only the fields the API shows. A new organisation whose name is in use isn't saved, and the result says so. A change is saved only at the revision the user last read. A change to a name in use throws MongoDB's duplicate key error (`isDuplicateKey`), because in a transaction it must abort it: the route turns it into 409 `NAME_IN_USE` once the transaction is over
- [src/repositories/delivery-groups.js](./src/repositories/delivery-groups.js) lists, reads, adds and changes delivery groups. It accepts only a delivery group's name and description, as text, and its organisation's internal ID when it's added, and gives back only the fields the API shows. A change can never set the organisation. A new delivery group whose name is in use isn't saved, and the result says so. A change is saved only at the revision the user last read, and a change to a name in use throws MongoDB's duplicate key error, which the route turns into 409 `NAME_IN_USE`
- `inTransaction` runs a check and the write it allows in one transaction, with majority reads and writes, where MongoDB runs transactions, and on its own where it doesn't. A check that reads other documents also needs a lock, because transactions only conflict when they write the same document
- `writeWithFollowUp` saves 2 writes that belong together, such as a change and its change history entry. In a transaction, reads and writes use a majority, and each commit attempt waits no longer than `MONGO_QUERY_TIMEOUT_MILLISECONDS`. If the commit's outcome is unknown (the error has MongoDB's `UnknownTransactionCommitResult` label, for example after a commit attempt runs past that time or the connection drops), the error is thrown but the writes may still have been saved, so callers must never assume nothing was written

### If MongoDB refuses validators or transactions

CDP hasn't yet said whether the service's MongoDB user can create collections with validators or run `collMod`, or whether its MongoDB runs transactions (BQ7). The service works either way and logs which way it's working:

- **Validators refused:** a collection is created without its validator, or keeps the one it has, and one warning at start-up names each collection affected, with `event.reason` `ERR_DATABASE_VALIDATOR_REFUSED` so it can be alerted on. Only MongoDB's "unauthorised" error does this: any other error stops start-up. The API's validation still checks everything. If the service's user can create a collection with a validator but can't run `collMod`, validators stay as the first release set them, so a later release that adds a field would have its writes refused: check this when CDP answers.
- **No transactions:** the service asks MongoDB at start-up (`server.transactionsSupported`). Without transactions, `writeWithFollowUp` saves the main write first, then the follow-up. If the follow-up fails, the main write stays saved and an error is logged, and the caller still sends its audit event.

### Changing the data model, and rolling back

- Change collections, validators and indexes only in code, through a pull request. Never edit them by hand in a CDP environment.
- To change an index, add a new one with a new name: MongoDB refuses an index with an existing name and different keys or options, and start-up then fails.
- To add a starting reference value, add it to the seed list. Never change or remove one that's been seeded in a shared environment.
- **Rollback:** set-up only adds collections, indexes and missing values, so an older release still starts against a newer database. Validators are the exception: an older release puts back its older validator at start-up, and documents with a newer field then can't be changed. So roll back a release that changes a validator with a small forward fix that keeps the new validator, not a plain revert, and say so in its pull request.

## Configuration

Every setting is an environment variable, read and checked by [src/config.js](./src/config.js). Set them for each CDP environment in [cdp-app-config](https://github.com/DEFRA/cdp-app-config): none of them is a secret. Copy [.env.example](./.env.example) to `.env` for local development.

| Name                                                                                | Purpose                                                                                                                                                                            | Default                                            | Required in CDP                                                  |
| :---------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------- | :--------------------------------------------------------------- |
| `ENVIRONMENT`                                                                       | The CDP environment (`dev`, `test`, `perf-test`, `ext-test`, `prod` and the others), or `local`                                                                                    | none: the service won't start without it           | Yes. CDP is expected to set it; if not, set it in cdp-app-config |
| `NODE_ENV`                                                                          | Must be `production` outside `local`. The container image sets it                                                                                                                  | none                                               | Yes (set by the image)                                           |
| `LOG_ENABLED`                                                                       | Logging on or off. Can't be `false` outside `local`                                                                                                                                | `true`, except in tests                            | No                                                               |
| `LOG_LEVEL`                                                                         | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. Must be `warn` or lower outside `local`                                                                            | `info`                                             | No                                                               |
| `LOG_FORMAT`                                                                        | `ecs` or `pino-pretty`. Must be `ecs` outside `local`                                                                                                                              | `ecs` in production, otherwise `pino-pretty`       | No                                                               |
| `CDP_AUDIT_ENABLED`                                                                 | Read by `@defra/cdp-auditing`. Can't be `false` outside `local`                                                                                                                    | `true`                                             | No                                                               |
| `MONGO_URI`                                                                         | MongoDB's address                                                                                                                                                                  | `mongodb://127.0.0.1:27017/?directConnection=true` | Set by CDP                                                       |
| `MONGO_QUERY_TIMEOUT_MILLISECONDS`                                                  | The longest a MongoDB query may run, and a transaction commit may wait, in milliseconds (`maxTimeMS` and `maxCommitTimeMS`), so a slow query fails rather than ties up the service | `5000`                                             | No                                                               |
| `RATE_LIMIT_SEARCHES_PER_MINUTE`                                                    | Searches, and separately people searches, each user can make a minute on each instance                                                                                             | `60`                                               | No                                                               |
| `RATE_LIMIT_CHANGES_PER_MINUTE`                                                     | Changes each user can make a minute on each instance                                                                                                                               | `30`                                               | No                                                               |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_ALLOWED_CLIENT_IDS`, `ENTRA_API_SCOPE` | Microsoft Entra ID, described under [Environment variables](#environment-variables)                                                                                                |                                                    | See there                                                        |

The other variables come from the CDP template, such as `PORT`, `MONGO_DATABASE`, `HTTP_PROXY` and `TRACING_HEADER`: see `src/config.js`.

## Authentication

Every route needs a Microsoft Entra ID access token unless it opts out with `options: { auth: false }`.
Only `GET /health` opts out, so that CDP's container health check works.

The Livestock Data Catalogue frontend signs the user in with Entra ID. It then sends the user's access token
on each call to this service:

```http
Authorization: Bearer <access token>
```

The `entra-id` auth strategy in [src/plugins/auth.js](./src/plugins/auth.js) is the server's default strategy.
It uses [jose](https://github.com/panva/jose) to check the token, following the CDP pattern in
[cdp-user-service-backend](https://github.com/DEFRA/cdp-user-service-backend/blob/main/src/helpers/azure-oidc.js).

### What the service checks

A request is refused with `401 Unauthorized` unless all of these are true:

- the `Authorization` header uses the `Bearer` scheme
- the token is signed with `RS256` by a key published at
  `https://login.microsoftonline.com/<ENTRA_TENANT_ID>/discovery/v2.0/keys`. Any other algorithm, including `HS256`
  and unsigned (`none`) tokens, is refused
- the issuer (`iss`) is `https://login.microsoftonline.com/<ENTRA_TENANT_ID>/v2.0`, so only v2.0 tokens from our tenant are accepted
- the audience (`aud`) is `<ENTRA_CLIENT_ID>` or `api://<ENTRA_CLIENT_ID>`: the API's App Registration
- the token has an expiry (`exp`) that has not passed and, if it has a not-before time (`nbf`), that time has
  been reached (15 seconds of clock tolerance)
- the token has a user object ID (`oid`) that is a GUID
- the delegated scopes (`scp`) include `ENTRA_API_SCOPE`. App-only tokens have no `scp` claim, so they are refused
- the token was issued to an allowed client application: its `azp` claim is one of `ENTRA_ALLOWED_CLIENT_IDS`, the UI's App
  Registration. This stops another app in the tenant calling the API with a token it got for itself ([ADR 0006](./docs/adr/0006-forward-the-users-token.md))

There are only 2 kinds of refusal, so callers can't tell why their token was refused:

| Request                                      | `WWW-Authenticate` header      |
| :------------------------------------------- | :----------------------------- |
| No `Authorization: Bearer <token>` header    | `Bearer`                       |
| A token that fails any check, for any reason | `Bearer error="invalid_token"` |

Both have the same body, `{ "errors": [{ "status": "401", "title": "Unauthorized" }] }`.

Every route except `GET /health` must use the default auth mode, `required`: the service won't start with a route
that uses `optional` or `try` (see [Start-up checks](#start-up-checks)).

The service logs the reason (for example `ERR_JWT_EXPIRED: exp`) as an ECS `event.reason`:

- at `warn` with the message `Access token rejected` when the token is at fault
- at `error` with the message `Access token could not be verified` when Entra's signing keys could not be
  fetched, for example because the proxy is misconfigured. The request is still refused with `401` (it fails closed).
  Only error codes are logged (`event.reason`, and a network error's code in `error.code`, such as `ECONNREFUSED`),
  never the library's message. Alert on this message

Logs never contain the token or its claims. The token's name, email address and object ID are personal data.

When the token is accepted, routes get these credentials:

```javascript
request.auth.credentials = {
  user: {
    id: '<oid claim, in lower case>'
  },
  scope: ['DataSteward'] // the user's app roles, or [] if they have none
}
```

Use `user.id` (the Entra Object ID) to identify a user, for example to record who changed something. The credentials
never hold the user's name or email address, so they can't reach a log or a response by mistake. People's names come
from Microsoft Graph when they're needed ([ADR 0005](./docs/adr/0005-read-people-from-entra-id.md)).

### Roles

The API's App Registration defines the app roles `CatalogueUser`, `DataSteward`, `Administrator` and `DataOwner`.
Their names are kept in [src/common/constants/roles.js](./src/common/constants/roles.js).
Roles in the token that are not on this list are ignored. `DataOwner` gives no rights in Phase 1: no route admits it.

Every route except `GET /health` must name the catalogue roles it admits with Hapi's `auth.access.scope`, or use the
`everyone` marker, which admits any one of `CatalogueUser`, `DataSteward` or `Administrator`. A signed-in user without
the role gets `403` with the code `FORBIDDEN`, including a user with no catalogue role or only `DataOwner`:

```javascript
import { everyone, roles } from '#/common/constants/roles.js'

// Any catalogue role
options: {
  auth: {
    access: {
      scope: everyone
    }
  }
}

// Administrators only
options: {
  auth: {
    access: {
      scope: [roles.administrator]
    }
  }
}
```

### Environment variables

| Name                       | Purpose                                                                                                  | Default          | Required                       |
| :------------------------- | :------------------------------------------------------------------------------------------------------- | :--------------- | :----------------------------- |
| `ENTRA_TENANT_ID`          | Directory (tenant) ID of the Entra tenant that issues the tokens (a GUID)                                | empty            | Yes when `NODE_ENV=production` |
| `ENTRA_CLIENT_ID`          | Application (client) ID of the API's App Registration (a GUID): every token's audience                   | empty            | Yes when `NODE_ENV=production` |
| `ENTRA_ALLOWED_CLIENT_IDS` | Application (client) IDs allowed to call the API, separated by commas: the UI's App Registration (GUIDs) | empty            | Yes when `NODE_ENV=production` |
| `ENTRA_API_SCOPE`          | Delegated scope the token must grant, as it appears in the `scp` claim (not the full URI)                | `access_as_user` | No                             |

`ENTRA_CLIENT_ID` changed meaning when the service moved to two App Registrations: it's now the API registration's
client ID, not the one the frontend signs in with, which goes in `ENTRA_ALLOWED_CLIENT_IDS`.

These values are identifiers, not secrets. Set them per environment in
[cdp-app-config](https://github.com/DEFRA/cdp-app-config), not as CDP Portal secrets.

The service will not start when `NODE_ENV` is `production` and `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` or
`ENTRA_ALLOWED_CLIENT_IDS` is not set. The CDP container image runs in production mode in every CDP environment, so
all CDP environments need all 3. A value that is not a GUID, or a scope name with spaces, also stops the service
from starting.

### App Registration settings

There are two App Registrations: the UI's, which the frontend signs users in with, and the API's, which exposes this
API and holds its app roles. The service relies on these settings on the API's App Registration. Check them when you
set up a new environment:

- **Expose an API**: the Application ID URI is `api://<client ID>`, and it has a delegated scope named
  `ENTRA_API_SCOPE` (`access_as_user` by default)
- **Access token version 2**: in the manifest, `api.requestedAccessTokenVersion` is `2`
  (`accessTokenAcceptedVersion` in the older manifest format). Version 1 tokens have a different issuer and are refused
- **App roles**: `CatalogueUser`, `DataSteward`, `Administrator` and `DataOwner`, allowed for users or groups, with
  these exact values. Assign them under the Enterprise Application. Entra then puts the user's roles in the access
  token's `roles` claim
- **Frontend sign-in**: the frontend asks for the scope `api://<API client ID>/<ENTRA_API_SCOPE>`, and its own client
  ID goes in `ENTRA_ALLOWED_CLIENT_IDS`
- **Assignment required** (required in every environment): set "Assignment required" to Yes on the Enterprise
  Application, so only users or groups assigned to the app can get a token for this API. Every route also needs a
  catalogue role

### Running locally

There is no local sign-in yet. If `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` and `ENTRA_ALLOWED_CLIENT_IDS` are not all set,
which is the default for `npm run dev`, the service:

- logs one warning when it starts: `Microsoft Entra ID is not configured ...`
- returns `401` for every protected route
- still answers `GET /health`

This fails closed: nothing is open just because the configuration is missing.

### Calling Entra through the CDP proxy

The service fetches Entra's signing keys from `login.microsoftonline.com` with Node's built-in `fetch`.
That domain is on CDP's default proxy allow list, so the service needs no allow-list change.

On CDP, outbound calls must go through the platform proxy. Node's `fetch` uses the proxy only when these variables are
set. Add them to the service's `default.env` (or a per-environment file) in
[cdp-app-config](https://github.com/DEFRA/cdp-app-config), as described in the
[CDP proxy guide](https://github.com/DEFRA/cdp-documentation/blob/main/how-to/proxy.md#using-the-proxy-in-your-node-service):

```bash
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://localhost:3128
NO_PROXY=.cdp-int.defra.cloud,.s3.eu-west-2.amazonaws.com,sqs.eu-west-2.amazonaws.com,sns.eu-west-2.amazonaws.com,dynamodb.eu-west-2.amazonaws.com
```

Without them, the signing keys can't be fetched and every protected route returns `401`. The service then logs
`Access token could not be verified` at `error`.

## Development helpers

### MongoDB Locks

If you require a write lock for Mongo you can acquire it via `server.locker` or `request.locker`:

```javascript
async function doStuff(server) {
  const lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  try {
    // do stuff
  } finally {
    await lock.free()
  }
}
```

Keep it small and atomic.

To wait while someone else holds a lock, use `waitForLock(locker, resource, { attempts, intervalMilliseconds, failureMessage })`, which throws a `LockUnavailableError` (code `ERR_LOCK_UNAVAILABLE`) if it's still held after the last attempt, and free it with `freeLock(lock, logger, failureMessage)`, which logs a warning rather than throwing ([src/common/helpers/mongo-lock.js](./src/common/helpers/mongo-lock.js)). Database set-up uses the `catalogue-database-set-up` lock, and a change of parent organisation the `organisation-hierarchy` lock.

You may use **using** for the lock resource management.
Note test coverage reports do not like that syntax.

```javascript
async function doStuff(server) {
  await using lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  // do stuff

  // lock automatically released
}
```

Helper methods are also available in `/src/helpers/mongo-lock.js`.

### Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the `HTTP_PROXY`
environment variable when deployed.

Node.js 24 routes outbound HTTP(S) requests, including `fetch`, through the proxy only when these variables are set
in [cdp-app-config](https://github.com/DEFRA/cdp-app-config):

```bash
NODE_USE_ENV_PROXY=1
HTTPS_PROXY=http://localhost:3128
NO_PROXY=...
```

See [Calling Entra through the CDP proxy](#calling-entra-through-the-cdp-proxy) for the values this service needs.

## Docker

Build:

```bash
docker build --no-cache --tag livestock-data-catalogue-backend .
```

Run:

```bash
docker run -p 3001:3001 \
  -e PORT=3001 \
  -e ENVIRONMENT=dev \
  -e MONGO_URI=<MongoDB URI> \
  -e ENTRA_TENANT_ID=<tenant GUID> \
  -e ENTRA_CLIENT_ID=<API client GUID> \
  -e ENTRA_ALLOWED_CLIENT_IDS=<UI client GUID> \
  livestock-data-catalogue-backend
```

The image runs in production mode, so it needs `ENVIRONMENT` set to a CDP environment's name (`local` is refused) and
the Entra ID settings, or it won't start (see [Start-up checks](#start-up-checks)). MongoDB must be running, for
example from [Docker Compose](#docker-compose).

### Docker Compose

A local environment with:

- Floci for AWS services (S3, SQS, SNS etc)
- MongoDB 7.0.28, as a single-node replica set
- This service, with `ENVIRONMENT=local`

```bash
docker compose up --build -d
```

There's no Redis: backends can't use it on CDP.

MongoDB runs as a single-node replica set called `rs0`, so the service can use transactions, as it can on CDP. Its
health check starts the replica set the first time it runs and is healthy once the node is the primary, and the
service waits for that. The replica set's member is called `mongodb:27017`, which only resolves inside Compose:

- the service in Compose connects with `MONGO_URI=mongodb://mongodb:27017/?replicaSet=rs0`
- from your machine (`npm run dev`, or a MongoDB client), connect with `mongodb://127.0.0.1:27017/?directConnection=true`,
  the default `MONGO_URI`

Mock AWS resources can be created when Floci starts up by editing the scripts in `./compose/floci/start.d/`.
MongoDB records can also be created when Mongo starts by editing the scripts in `./compose/mongo/`.

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

SonarCloud analyses pull requests from this repository and every push to
`main`. See the
[project dashboard](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend).

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
