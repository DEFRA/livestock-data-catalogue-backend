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
  - [Starting records and one-off data changes](#starting-records-and-one-off-data-changes)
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
- [People from Microsoft Entra ID](#people-from-microsoft-entra-id)
  - [The on-behalf-of exchange](#the-on-behalf-of-exchange)
  - [Microsoft Graph](#microsoft-graph)
  - [When Entra ID can't be used](#when-entra-id-cant-be-used)
  - [Setting up an environment](#setting-up-an-environment)
  - [Personal data](#personal-data)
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

A third `overrides` entry (`"mongodb-memory-server-core": { "mongodb": "$mongodb" }`) makes the in-memory MongoDB that the tests start use this service's `mongodb` driver (7.9.1), because `vitest-mongodb` (1.0.3, the latest) brings a 6.x driver that `npm audit` reports as critical (GHSA-qmhq-mh7j-xr7c, fixed from 7.8.0), and no release of it or of `mongodb-memory-server` 11.x uses a fixed driver. It only affects the test tooling. **Follow-up:** adopt `mongodb-memory-server` 12 (or a `vitest-mongodb` that uses it) and remove the override, not before 15 December 2026, when `mongodb-memory-server` 12.0.0 (published on 8 December 2026) passes the 7-day `min-release-age`. Then delete the entry, run `npm install`, check that `npm audit --audit-level=critical` still passes and that `.vite/mongo-memory-server.js` still starts the replica set.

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

| ADR                                                               | Decision                                                                      | Status   |
| :---------------------------------------------------------------- | :---------------------------------------------------------------------------- | :------- |
| [0001](./docs/adr/0001-use-json-api.md)                           | Use JSON:API, with `/v1` addresses, and write the OpenAPI document first      | Proposed |
| [0002](./docs/adr/0002-link-records-by-internal-id.md)            | Link records by internal ID, so renames keep their links                      | Proposed |
| [0003](./docs/adr/0003-optimistic-concurrency.md)                 | Optimistic concurrency with `ETag` and `If-Match`, with a shared entity tag   | Proposed |
| [0004](./docs/adr/0004-change-history-and-audit.md)               | Keep a change history for the history page, and send audit events for the SOC | Proposed |
| [0005](./docs/adr/0005-read-people-from-entra-id.md)              | Read people's names from Microsoft Entra ID through Microsoft Graph           | Proposed |
| [0006](./docs/adr/0006-forward-the-users-token.md)                | Forward the signed-in user's access token, and check it was issued to the UI  | Proposed |
| [0007](./docs/adr/0007-search-in-mongodb.md)                      | Search data assets in MongoDB on precomputed words, not Atlas Search          | Proposed |
| [0008](./docs/adr/0008-apply-one-off-data-changes-at-start-up.md) | Apply one-off data changes at start-up, once each, and record them            | Proposed |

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

- [src/routes/openapi-contract.test.js](./src/routes/openapi-contract.test.js) fails if Hapi registers a route the document doesn't have, or the document has an operation that isn't registered: every Phase 1 operation is built, so the two must match in full. To add an operation, add it to the document and build its route in the same pull request. It also checks each route admits exactly the roles its operation lists in `x-route-roles` or `x-roles`.
- `expectResponseToMatchOpenApi(response, { method, path })` in [test/helpers/openapi.js](./test/helpers/openapi.js) checks a response's status, media type and body against the operation's documented response, and that each error code is in its `x-error-codes`. Use it in every route test. `expectErrorToMatchOpenApi(response, 'NotFound')` does the same for an error that belongs to no operation.
- [src/routes/authorisation.test.js](./src/routes/authorisation.test.js) takes every route from Hapi's route table and checks it refuses a request with no token (401), and a user with no catalogue role or only `DataOwner` (403).

## API endpoints

| Endpoint                                                                                  | Description                                                                          | Authentication                                                                          |
| :---------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------- |
| `GET: /health`                                                                            | Health, answered as plain JSON                                                       | None (CDP health check)                                                                 |
| `GET: /v1/me`                                                                             | The signed-in user's Entra Object ID, catalogue roles and registered person          | Entra ID access token and any catalogue role                                            |
| `GET: /v1/data-assets`                                                                    | Search and browse data assets, with facets, or list the data assets the user manages | Entra ID access token and any catalogue role                                            |
| `POST: /v1/data-assets`                                                                   | Create a draft data asset                                                            | Entra ID access token and the `DataSteward` role                                        |
| `GET: /v1/data-assets/{dataAssetIdentifier}`                                              | One data asset, if the user can see it                                               | Entra ID access token and any catalogue role                                            |
| `PATCH: /v1/data-assets/{dataAssetIdentifier}`                                            | Change a data asset's details                                                        | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `DELETE: /v1/data-assets/{dataAssetIdentifier}`                                           | Delete a draft that has never been published                                         | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `GET: /v1/data-assets/{dataAssetIdentifier}/publication-checks`                           | Every outstanding publication check, and the recommendations                         | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/data-assets/{dataAssetIdentifier}/publications`                                | Publish a draft                                                                      | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/data-assets/{dataAssetIdentifier}/deprecations`                                | Deprecate a published data asset, naming its replacement                             | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/data-assets/{dataAssetIdentifier}/retirements`                                 | Retire a draft, published or deprecated data asset                                   | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `GET: /v1/data-assets/{dataAssetIdentifier}/changes`                                      | A page of a data asset's change history, newest first                                | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/data-assets/{dataAssetIdentifier}/data-asset-relationships`                    | Relate a data asset to another data asset or an `https` address                      | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `DELETE: /v1/data-assets/{dataAssetIdentifier}/data-asset-relationships/{relationshipId}` | Remove a relationship                                                                | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/data-assets/{dataAssetIdentifier}/distributions`                               | Add a distribution                                                                   | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `PATCH: /v1/data-assets/{dataAssetIdentifier}/distributions/{distributionId}`             | Change a distribution                                                                | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `DELETE: /v1/data-assets/{dataAssetIdentifier}/distributions/{distributionId}`            | Remove a distribution                                                                | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/data-assets/{dataAssetIdentifier}/governance-assignments`                      | Add a Data Owner or Data Steward                                                     | Entra ID access token and any catalogue role; only the `Administrator` role may make it |
| `PATCH: /v1/data-assets/{dataAssetIdentifier}/governance-assignments/{assignmentId}`      | End, re-date or withdraw a governance assignment                                     | Entra ID access token and any catalogue role; only the `Administrator` role may make it |
| `POST: /v1/data-assets/{dataAssetIdentifier}/data-owner-changes`                          | Change the Data Owner in one step                                                    | Entra ID access token and any catalogue role; only the `Administrator` role may make it |
| `POST: /v1/data-assets/{dataAssetIdentifier}/custodians`                                  | Add a Data Custodian                                                                 | Entra ID access token and any catalogue role; only the `Administrator` role may make it |
| `PATCH: /v1/data-assets/{dataAssetIdentifier}/custodians/{custodianId}`                   | End, re-date or withdraw a Data Custodian                                            | Entra ID access token and any catalogue role; only the `Administrator` role may make it |
| `GET: /v1/{reference list}`                                                               | Every value in one of the 16 reference lists below                                   | Entra ID access token and any catalogue role                                            |
| `POST: /v1/{reference list}`                                                              | Add a value to one of the 13 reference lists held in the database (not code lists)   | Entra ID access token and the `Administrator` role                                      |
| `GET: /v1/organisations`                                                                  | A page of organisations, by name                                                     | Entra ID access token and any catalogue role                                            |
| `POST: /v1/organisations`                                                                 | Create an organisation                                                               | Entra ID access token and the `Administrator` role                                      |
| `GET: /v1/organisations/{organisationId}`                                                 | One organisation                                                                     | Entra ID access token and any catalogue role                                            |
| `PATCH: /v1/organisations/{organisationId}`                                               | Rename an organisation, or change its details, type or parent                        | Entra ID access token and the `Administrator` role                                      |
| `GET: /v1/delivery-groups`                                                                | A page of delivery groups, by name                                                   | Entra ID access token and any catalogue role                                            |
| `POST: /v1/delivery-groups`                                                               | Create a delivery group in an organisation                                           | Entra ID access token and the `Administrator` role                                      |
| `GET: /v1/delivery-groups/{deliveryGroupId}`                                              | One delivery group                                                                   | Entra ID access token and any catalogue role                                            |
| `PATCH: /v1/delivery-groups/{deliveryGroupId}`                                            | Rename a delivery group, or change its description                                   | Entra ID access token and the `Administrator` role                                      |
| `GET: /v1/people`                                                                         | A page of registered people, with names and email addresses from Entra ID            | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/people/searches`                                                               | Registered people whose name matches, sent by POST                                   | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `GET: /v1/people/{personId}`                                                              | One registered person                                                                | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/people`                                                                        | Register a person from Microsoft Entra ID                                            | Entra ID access token and the `Administrator` role                                      |
| `POST: /v1/directory-users/searches`                                                      | Search Microsoft Entra ID by name, for someone to register                           | Entra ID access token and the `Administrator` role                                      |
| `GET: /v1/keywords`                                                                       | A page of keywords, by name, optionally those whose name starts with some text       | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/keywords`                                                                      | Find a keyword by name, ignoring case, or add it                                     | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `GET: /v1/information-assets`                                                             | A page of information assets, by name                                                | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/information-assets`                                                            | Add an information asset                                                             | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `GET: /v1/data-services`                                                                  | A page of data services, by title                                                    | Entra ID access token and the `DataSteward` or `Administrator` role                     |
| `POST: /v1/data-services`                                                                 | Add a data service                                                                   | Entra ID access token and the `DataSteward` or `Administrator` role                     |

`GET /v1/me` tells the frontend which catalogue roles the user has, so it can decide what to show: with two App Registrations, the frontend's own sign-in token has no roles. It also links to the user's registered person (`relationships.person`), found by their Entra Object ID, or gives `null` if they aren't registered, so the frontend can tell a data steward to ask a catalogue administrator to register them. It never returns the user's name or email address, and reads nothing from Entra ID. Every route still checks the roles itself.

### Data assets

[src/routes/v1/data-assets.js](./src/routes/v1/data-assets.js) creates, reads and deletes data assets (S05, S11), and [src/routes/v1/data-asset-updates.js](./src/routes/v1/data-asset-updates.js) changes their details (S05 to S16, S25). The rules they share are pure functions in [src/domain](./src/domain): `identifiers.js` (the S05 sequence), `periods.js` ("current on a date"), `permissions.js` (who can see and manage what, `meta.permissions` and the role a change is made in), `material-changes.js` (what's material, and change history entries), `data-asset-creation.js` (what a new data asset starts with), `data-asset-changes.js` (what a change does, in the order of the save rules, BD15), `publication-checks.js` (the S26 checks), `publication-states.js` (the allowed state changes, S11) and `publication-actions.js` (what Publish, Deprecate and Retire do).

[src/routes/v1/data-asset-search.js](./src/routes/v1/data-asset-search.js) searches and browses them (journey 1, S07, S09, S11), with its query parameters in [data-asset-search-query.js](./src/routes/v1/data-asset-search-query.js), and the search rules in `search-words.js` ([ADR 0007](./docs/adr/0007-search-in-mongodb.md)):

- **Search and browse** (`GET /v1/data-assets`, everyone, rate-limited as a search): only published and deprecated data assets, for every role, 10 a page (`page[size]` 1 to 100), as summaries (`titleName`, `description`, `modificationDate`, `metadataDate` and `nextReviewDate`, and the links `dataAssetType`, `domain`, `organisation`, `deliveryGroup` and `publicationState`, with `data: null` when there's none). `meta` has the total, the page, `appliedFilters` and `facets`.
  - `filter[search]`: trimmed, runs of white space made single and normalised to NFC; at most 100 characters (counted as characters) and 400 as sent, else 400 `SEARCH_TERMS_TOO_LONG`. Every word must match the start of a word in the title, a keyword or the description, ignoring case, so "old" doesn't find "holding". Words have only letters, marks and numbers, so punctuation and pattern characters are ignored, and terms with no words find everything. Results are ranked: title matches, then keyword matches, then the rest, each by title.
  - `filter[dataAssetType]`, `filter[domain]`, `filter[category]` (codes) and `filter[organisation]`, `filter[deliveryGroup]` (internal IDs), at most 50 in each, separated by commas: values in one filter widen the results, different filters narrow them. Well-formed values the service doesn't know are ignored, and `appliedFilters` shows those it applied; anything else gets 400 `INVALID_QUERY_PARAMETER`.
  - `meta.facets`: for each filter, the values that would find at least 1 data asset alongside the search words and the other filters, by name A to Z, with the count. With no search words or filters, `domain` and `organisation` are the home page's "Browse by" counts. Drafts and retired data assets are never counted.
  - `sort`: `titleName`, `-modificationDate` or `-metadataDate`, separated by commas, then by title; anything else gets 400. The home page's "Recently updated" is `sort=-modificationDate&page[size]=5`, which `idx_dataAssets_publicationStateCode_modificationDate_titleName` serves with the title collation.
  - `include`: `organisation`, `deliveryGroup` or both, for the page's records. A page past the last has no data assets and the total, and a page number or size that isn't a whole number in range, or any other query parameter, gets 400 `INVALID_QUERY_PARAMETER`.
- **Your data assets** (`GET /v1/data-assets?filter[managed]=true`, data stewards and catalogue administrators; anyone else 403 `FORBIDDEN`): an administrator gets every data asset, and a data steward those they're a current Data Steward of, in any state, drafts first, then by title. `filter[publicationState]` narrows it, and is refused with 400 `INVALID_QUERY_PARAMETER` without `filter[managed]=true`. The search words, filters and `sort` apply as above, and there are no facets.

- **Who manages a data asset:** a catalogue administrator, or a current Data Steward of it who also holds the `DataSteward` role (BQ10). A Data Steward assignment is current from its effective from date to its effective to date, or with no end date, and never once it's withdrawn (BQ13). Being its Data Owner, or holding only the `DataOwner` role, isn't enough (Q40, BQ9).
- **Create a draft** (`POST /v1/data-assets`, rate-limited as a change): only a user with the `DataSteward` role, also when they're an administrator (A10), else 403 `DATA_STEWARD_ONLY`, and only a registered person, else 403 `PERSON_NOT_REGISTERED` (BQ11). Both are checked before the body. The body has the attributes `titleName` (at most 200 characters) and `description` (at most 2,000) and the relationship `organisation`, all needed: every problem is reported at once (400 `REQUIRED`, `TOO_LONG`). Then, in the order of the rules: the body's type (409 `ID_MISMATCH`), an `id` (403 `IDENTIFIER_IS_GENERATED`: "Data Asset Identifiers are generated by the application") and each member only the service sets (403 `READ_ONLY`, `ACCEPTANCE_DATE_IS_SET_ON_PUBLISH`, `USE_PUBLISH` or `USE_STATE_ACTIONS`, all at once), the organisation exists (404 `UNKNOWN_ORGANISATION`), and the title isn't any data asset's, ignoring case, in any state (409 `TITLE_NAME_IN_USE`; the unique index decides when 2 creates take it at once). Only then is the next identifier issued. The data asset is saved in Draft, with a review frequency of 12 months, today's Metadata Date and the creator as its Data Steward from today, with no end date, together with a `CREATED` change history entry. The 201 has a `Location` header and `ETag: "1"`.
- **Identifiers** run from DA11111 to DAZZZZZ: position _n_ written in base 33 with the digits 1 to 9 and the letters A to Z without I and L. The `dataAssetIdentifier` sequence issues each with one atomic `$inc`, waiting for a majority, so 2 creates at once never get the same one, and one is never issued twice, even after its draft is deleted. After DAZZZZZ, creating gets 409 `IDENTIFIERS_EXHAUSTED`.
- **Read one** (`GET /v1/data-assets/{dataAssetIdentifier}`, everyone): a published or deprecated data asset, or a draft or retired one the user manages. Anyone else, an unknown identifier and an identifier that doesn't match `^DA[1-9A-HJKM-Z]{5}$` all get the same 404 `NOT_FOUND`. `meta.permissions` says what the user may do with it (A5). Someone who doesn't manage it gets only its current Data Owner, Data Stewards and Data Custodians (never an assignment in a role an administrator added, BQ12), no approver, and no relationship to a data asset they can't see (A3, A4). Its `ETag` is its revision, and `If-None-Match` with it gets 304 before anyone's details are read or recorded as provided. The tag follows the saved revision only, while what's shown depends on the user and the day, so the UI should only send it for the same user, on the same day, with the same `include`. A `HEAD` request goes through the same checks, and gets the headers without anyone's details being read or recorded as provided, so its `Content-Length` doesn't count `included`. Reading a data asset is rate-limited as `peopleSearches`, because it can give people's names.
- **`include`** can add, in `included`: `organisation`, `deliveryGroup`, `informationAsset`, `creator`, `lastReviewedBy`, `keywords`, `distributions`, `distributions.dataService`, `governanceAssignments`, `governanceAssignments.person`, `custodians`, `custodians.organisation`, `dataAssetRelationships`, `dataAssetRelationships.target`, and `approvedBy` for its managers only: anyone else gets 400 `INVALID_QUERY_PARAMETER`, logged as a security event (`ERR_INCLUDE_NOT_ALLOWED`). Visibility is checked first, so that never reveals a hidden data asset. A path with a dot also includes the items it passes through. People come with their names from Entra ID: its managers get them as the people API shows them; anyone else gets a current Data Owner's or Data Steward's name, email address and organisation, and the creator's or last reviewer's name only, once each. A related data asset is only included if the user can see it. A response that gives people's names sends a `Personal data provided` audit event (`event.action` `data-asset-read`).
- **Delete a draft** (`DELETE /v1/data-assets/{dataAssetIdentifier}`, its managers, rate-limited as a change): checked in this order: it's visible (404) and the user manages it (403 `FORBIDDEN`), it isn't retired or in a state with no behaviour (409 `INVALID_STATE_CHANGE`), its revision (428 or 412), and it has never been published (409 `PUBLISHED_CANNOT_BE_DELETED`: it "can only be deprecated or retired"). Then it takes the `data-asset-identifier:<identifier>` lock in `mongo-locks` (waiting up to 5 seconds, else 500), so a relationship to it can't be added at the same moment (A6), and, in one transaction, refuses if any data asset relates to it, in any state (409 `DRAFT_IS_LINKED`, D42), or deletes it and its change history. The error lists the identifiers of the linking data assets the user can see in `meta.dataAssetIdentifiers`, and counts the others in `meta.otherDataAssetCount` (A3). The 204 has no body.
- **Change its details** (`PATCH /v1/data-assets/{dataAssetIdentifier}`, its managers, rate-limited as a change): the attributes and relationships of S05 to S16 and S25, sending only the members to change, with its `If-Match`. Checked in the order of the rules, section 5, and before the body is read: it's visible (404), the user manages it (403 `FORBIDDEN`: a data steward who isn't a current Data Steward of it, or its Data Owner, gets 403 for a published or deprecated one and 404 for a draft or retired one), it isn't retired (409 `RETIRED_IS_READ_ONLY`), and its revision (428 or 412). Then the body's shape (400, every problem at once), its `type` (409 `ID_MISMATCH`) and `id` (409 `IDENTIFIER_IS_GENERATED`), and each member only the service sets (403 `READ_ONLY`, `ACCEPTANCE_DATE_IS_SET_ON_PUBLISH`, `USE_PUBLISH`, `USE_STATE_ACTIONS` or `OWNING_ORGANISATION_IS_FIXED`, all at once). Saving the values it already has changes nothing (D40): 200, the same revision and Metadata Date, and no history or audit. Otherwise: every code and linked record exists (404 `UNKNOWN_CODE` in the stories' words, `UNKNOWN_DELIVERY_GROUP`, `UNKNOWN_INFORMATION_ASSET`, `UNKNOWN_KEYWORD` or `CHOOSE_REGISTERED_PERSON`, each pointing at its member or list item, all at once), the title isn't another data asset's (409 `TITLE_NAME_IN_USE`), and the 5 pairs of dates are in order with the stored ones (422 `DATE_ORDER`, such as "Modification Date cannot be before Creation Date").
  - `null` removes an optional value, and so does optional text that's blank once trimmed, so a cleared form field never keeps its old value. A blank or `null` title or description gets 400 `REQUIRED`. On create, blank optional text counts as not sent instead.
  - Dates are `YYYY-MM-DD` (400 `NOT_A_DATE` for a date and time, `NOT_A_REAL_DATE` for 30 February). `reviewFrequencyMonthQuantity` is a whole number from 1 to 120 (400 `REVIEW_FREQUENCY_TOO_LOW` or `REVIEW_FREQUENCY_TOO_HIGH`).
  - `categories`, `keywords` and `jurisdictions` are replaced in full, and a repeated value is saved once. At most 30 keywords (400 `TOO_MANY_ITEMS`: "Enter 30 keywords or fewer") and 1,000 categories or jurisdictions. Keywords are found or added first with `POST /v1/keywords`.
  - A material change (rules, section 4) to a published data asset sends it back to Draft, so catalogue users can't see it until it's published again (Q41), and the history gets a `CHANGED` entry and, a millisecond later, a `RETURNED_TO_DRAFT` entry, so newest first always lists the return to Draft first. A change that isn't material, such as the review details, the delivery group or the Valid To Date, keeps it published, with no history entry. A deprecated data asset stays deprecated, unless the change would make it newly fail a publication check, which is refused with 409 `DEPRECATED_MUST_STAY_COMPLETE`, one error for each, naming the member that fixes it in `meta.member` (Q42). The response's `meta.returnedToDraft` says whether it went back to Draft (A5).
  - The Metadata Date is set to today, the revision goes up by 1, and the search words are made again when the title, description or keywords change. The change and its history entries are written in one transaction, guarded by the revision, so 2 saves at once can't both win (BD7); if MongoDB can't say whether the commit was saved, the service looks for the revision it saved before it answers.
- **Relationships** ([src/routes/v1/data-asset-relationships.js](./src/routes/v1/data-asset-relationships.js), its managers, rate-limited as a change, with the data asset's `If-Match`, checked as for a change before the body is read): `POST …/data-asset-relationships` relates it to another data asset, by its identifier, or to an `https` address outside the catalogue (S16, Q9, BQ20), with the relationship `relationshipType` from `/v1/relationship-types` (else 404 `UNKNOWN_CODE`) and an optional `description`. A data asset target that doesn't exist and one the user can't see both get 404 `UNKNOWN_DATA_ASSET`, so a hidden identifier is never revealed (A3). The same target and type twice gets 409 `RELATIONSHIP_ALREADY_RECORDED`; a target that's neither an identifier nor an `https` address 422 `INVALID_RELATIONSHIP_TARGET`; the data asset itself 422 `RELATED_TO_ITSELF`; and a 101st relationship 409 `LIST_FULL` ("A data asset can have up to 100 related resources", A8). Adding one to a data asset takes the `data-asset-identifier:<target>` lock for the check and the write, the same lock deleting a draft takes, so the target can't be deleted at the same moment (A6, D42). The 201 has the relationship, `meta.returnedToDraft` and the data asset's new `ETag`, and no `Location` header. `DELETE …/data-asset-relationships/{relationshipId}` removes one, including one whose target the user can't see, and answers 200 with `meta.returnedToDraft` (A5). Relationships aren't material, as `material-changes.js` defines it, so neither sends a published data asset back to Draft or writes a history entry; both set the Metadata Date. Each is written as a change to the data asset's details is, in a transaction that waits for a majority, so a draft's delete, under the same lock, always sees a relationship added to it. Each logs one line (`Data asset relationship added` or `removed`) and sends one audit event, with the data asset's identifier and the relationship's ID in `dataAssetRelationship.id`.
- **Distributions** ([src/routes/v1/distributions.js](./src/routes/v1/distributions.js), its managers, rate-limited as a change, with the data asset's `If-Match`, checked as for a change before the body is read; the rules are in [src/domain/distributions.js](./src/domain/distributions.js)): how users get a data asset's data (S18 to S24, Q27).
  - `POST …/distributions` adds one. Only its `name` is needed to save (400 `REQUIRED`); the publication checks need the rest. Attributes: `name` (at most 200 characters, unique in the data asset ignoring case, else 409 `DISTRIBUTION_NAME_IN_USE`; other data assets can use it), `description`, `accessReference` and `downloadReference` (`https` or `http`), `brokerReference` (`https`, `http`, `amqps`, `amqp`, `mqtts`, `mqtt` or `kafka`, shown as text, never as a link), `topicName`, `byteSizeQuantity` (a whole number, 0 or more, else 400 `NEGATIVE_BYTE_SIZE`; a fraction or text 400 `INVALID_FORMAT`) and `versionNumber`. Any other address gets 400 `INVALID_URI` (BQ24). Relationships: `distributionType`, `accessMethod`, `distributionFormat`, `authenticationMethod` and `licence`, codes from their reference lists (else 404 `UNKNOWN_CODE`, such as `"PDF" is not a recognised Distribution Format`), and `dataService` (else 404 `UNKNOWN_DATA_SERVICE`). A 51st distribution gets 409 `LIST_FULL` ("A data asset can have up to 50 distributions", A8). A deprecated data asset can't gain one: 409 `DEPRECATED_CANNOT_ADD_DISTRIBUTION` ("You cannot add a distribution to a deprecated data asset.", follow-up (d), BQ14). The 201 has the distribution, `meta.returnedToDraft` and the data asset's new `ETag`, and no `Location` header.
  - `PATCH …/distributions/{distributionId}` changes one, sending only the members to change: `null`, or blank text, removes a value, but not the name. When an event stream's type changes to another, or is removed, its broker reference and topic name are cleared, even when the same change sends them (A2, REG-BR-019). Saving the values it already has changes nothing (D40).
  - `DELETE …/distributions/{distributionId}` removes one (Q27), and answers 200 with `meta.returnedToDraft` (A5). A distribution is looked up only inside the data asset in the address: one from another data asset, or an ID that isn't a UUID, gets 404.
  - Every change to a distribution is material: a published data asset goes back to Draft, with `CHANGED` and `RETURNED_TO_DRAFT` history entries. Each entry holds the distribution's ID and name and, for a change, each member it changed with its old and new values. A deprecated data asset stays deprecated, but can't lose its only distribution or be left failing any other publication check (409 `DEPRECATED_MUST_STAY_COMPLETE`, Q42). A retired one can't change (409 `RETIRED_IS_READ_ONLY`).
  - A byte size over 2 GB is stored as a BSON long, and read back as a whole number. Each change logs one line (`Distribution added`, `changed` or `removed`) with the data asset's identifier and the distribution's ID in `distribution.id`, never the distribution's name or addresses, and sends one audit event with the same IDs and the member names it changed.
- **Who is responsible** ([src/routes/v1/governance-assignments.js](./src/routes/v1/governance-assignments.js) and [src/routes/v1/custodians.js](./src/routes/v1/custodians.js), rate-limited as a change, with the data asset's `If-Match`; the rules are in [src/domain/governance.js](./src/domain/governance.js) and [src/domain/governance-coverage.js](./src/domain/governance-coverage.js)): only a catalogue administrator adds, ends, re-dates or withdraws a data asset's Data Owners, Data Stewards and Data Custodians, or changes its Data Owner (S17, Q24, BQ13). The routes admit every catalogue role so the answer can say why: checked before the body is read, a data asset the user can't see gets 404, a data steward who can see it, even its current Data Steward, gets 403 `ASK_CATALOGUE_ADMINISTRATOR` ("Ask a catalogue administrator to change who is responsible for this data asset"), anyone else 403 `FORBIDDEN`, then 409 `RETIRED_IS_READ_ONLY`, and 428 or 412 for its revision.
  - `POST …/governance-assignments` adds a Data Owner or Data Steward: the relationships `person` (a registered person: a link of another type gets 422 `ROLE_MUST_BE_PERSON`, and one that isn't registered 404 `CHOOSE_REGISTERED_PERSON`) and `governanceRole` (a code from `/v1/data-asset-governance-roles`, else 404 `UNKNOWN_CODE`), and the attributes `effectiveFromDate` and, optionally, `effectiveToDate` (422 `DATE_ORDER` if it's before the start). Data Owner periods never overlap (409 `DATA_OWNER_OVERLAP`: "End the current Data Owner assignment first"), and the same person never holds the same role in overlapping periods, or twice from the same date, even when one was withdrawn, because the person, role and start date are its key (409 `ASSIGNMENT_OVERLAP`). A linkage type over 50 characters, or ID over 200, gets 400 `TOO_LONG`. Several Data Stewards can be current together. A 201st assignment gets 409 `LIST_FULL` ("A data asset can have up to 200 assignments", A8).
  - `POST …/custodians` adds a Data Custodian: the relationship `organisation` (a link of another type gets 422 `CUSTODIAN_MUST_BE_ORGANISATION`, and one that doesn't exist 404 `UNKNOWN_ORGANISATION`) and the same dates. The same organisation from the same date gets 409 `CUSTODIAN_ALREADY_FROM_DATE`, also when that one was withdrawn, and a 51st custodian 409 `LIST_FULL`. Several can be current together.
  - `PATCH …/governance-assignments/{assignmentId}` and `PATCH …/custodians/{custodianId}` send `effectiveToDate`, `withdrawnFlag: true`, or both. An assignment ended on 31 March stops being current on 1 April. An end date can be changed but not removed, and a withdrawal is never undone: `null`, `false`, the start date and the person, role or organisation each get 403 `READ_ONLY`, all at once. A new end date is checked again for overlaps (409 `DATA_OWNER_OVERLAP` or `ASSIGNMENT_OVERLAP`). Withdrawing corrects a mistake: the item is kept and shown to its managers as withdrawn, but is never current, so it doesn't count for the publication checks, for who manages the data asset, for "Your data assets" or for what catalogue users see, and a corrected Data Owner can start on the same date. The values it already has change nothing (D40).
  - `POST …/data-owner-changes` ends the current Data Owner and adds the new one in one step (D39): `currentDataOwnerEffectiveToDate`, `newDataOwnerEffectiveFromDate` and the relationship `newDataOwner`. It needs a current Data Owner with no end date, else 409 `NO_CURRENT_DATA_OWNER`; the new owner must be registered (404 `CHOOSE_REGISTERED_PERSON`); the end date can't be before their start, and the new owner must start after it (422 `DATE_ORDER` for each); the new owner's period can't overlap another Data Owner's (409 `DATA_OWNER_OVERLAP`) or repeat a withdrawn assignment's key (409 `ASSIGNMENT_OVERLAP`); and the list must have room (409 `LIST_FULL`). It's saved only if the whole change is valid, so there's never a time with 2 Data Owners. The 201 has the new Data Owner's assignment.
  - Every change is material: a published data asset goes back to Draft, with `CHANGED` and `RETURNED_TO_DRAFT` history entries. Each entry's items hold the assignment's ID, the person's internal ID, the role and dates, or the custodianship's ID, the organisation's internal ID and dates, with an end date's old and new values, as `ADDED`, `CHANGED` or `WITHDRAWN`; never a person's name. A deprecated data asset stays deprecated, but must keep exactly 1 Data Owner and at least 1 Data Steward on **every day from today on** (BQ26): a change that would newly leave a day without one gets 409 `DEPRECATED_NEEDS_DATA_OWNER` ("To change who it is, use “Change the data owner”"), `DEPRECATED_NEEDS_DATA_STEWARD` ("Add another data steward before you end this one") or `DEPRECATED_DATA_OWNER_GAP` (the new Data Owner must start the day after the current one stops). The same every-day rule is part of the check that keeps any change to a deprecated data asset complete (`newPublicationProblems`), so every path applies it. The responses have the item, `meta.returnedToDraft` and the data asset's new `ETag`, and no `Location` header.
  - Each change logs one line (`Governance assignment added` or `changed`, `Data owner changed`, `Data custodian added` or `changed`) with the data asset's identifier and the item's ID in `governanceAssignment.id` or `dataCustodian.id` (for a change of Data Owner, the new one's, and the ended one's in `endedGovernanceAssignment.id`), and sends one audit event with the same IDs, who did it, `CATALOGUE_ADMINISTRATOR` and the member names it changed.
- **Publication** ([src/routes/v1/publication-checks.js](./src/routes/v1/publication-checks.js), [publications.js](./src/routes/v1/publications.js), [deprecations.js](./src/routes/v1/deprecations.js) and [retirements.js](./src/routes/v1/retirements.js); the rules are in [src/domain/publication-states.js](./src/domain/publication-states.js) and [publication-actions.js](./src/domain/publication-actions.js)): only the service sets the publication state, and each change has its own action, for the data asset's managers only (S11). Each action is checked before the body is read, as a change is: 404 if the user can't see the data asset, 403 `FORBIDDEN` if they don't manage it, 409 `INVALID_STATE_CHANGE` if its state doesn't allow the action (in the story's words, such as "A deprecated or retired data asset cannot be published again"), and 428 or 412 for its revision. The body's `type` must be the action's (409 `ID_MISMATCH`), and an `id` gets 403 `READ_ONLY`.
  - `GET …/publication-checks` gives every outstanding S26 check on the stored data asset at once, each with its code, the story's words and the member that fixes it (`ATTRIBUTE_OUTSTANDING` with `accessRightsDescription`, `CATEGORY_REQUIRED` with `categories`, `DISTRIBUTION_LICENCE_REQUIRED` with `distributions/<id>/licence`, and the others in the rules, section 8), and `DATA_CUSTODIAN_RECOMMENDED` in `recommendations` when there's no current Data Custodian. A data asset that has never been published also has today, which becomes its Acceptance Date, checked against its Creation Date (`DATES_CONFLICT` with `acceptanceDate`, A10). The `ETag` is the data asset's revision.
  - `POST …/publications` (`{ "data": { "type": "publications" } }`) publishes a draft: the checks run again on the stored data asset, and every outstanding one is refused at once with 409, each naming its member in `meta.member` (A7); it stays a draft. No one approves it (Q23). On its first publication today becomes its Acceptance Date; publishing it again after a return to Draft keeps the first (Q29). The recommendations come back in `meta.recommendations`.
  - `POST …/deprecations` deprecates a published data asset, with the relationship `replacement`: a data asset by its identifier, or `null` for none (400 `REQUIRED` without it). A replacement adds a `REPLACED_BY` relationship, replacing any earlier one; naming the one already recorded keeps it, and `null` leaves the relationships as they are. A replacement that doesn't exist and one the user can't see both get 404 `UNKNOWN_DATA_ASSET` (A3); the data asset itself, a draft or a retired one 422 `INVALID_REPLACEMENT`; and one that would be the 101st relationship 409 `LIST_FULL`. Catalogue users still see a deprecated data asset, and its lifecycle state doesn't change.
  - `POST …/retirements` retires a draft, published or deprecated data asset, and catalogue users no longer see it. A published or deprecated one can record `deletionDate` (S06); a draft is retired with no checks (Q22), and a Deletion Date for one gets 403 `READ_ONLY`.
  - Each action sets the Metadata Date, is saved with its `If-Match` and a `PUBLISHED`, `DEPRECATED` or `RETIRED` change history entry, and logs one line (`Data asset published`, `deprecated` or `retired`) and sends one audit event (`data-asset-published`, `data-asset-deprecated` or `data-asset-retired`) with the members it changed. The 201 returns that entry, as the history shows it, with `meta.returnedToDraft: false` and the data asset's new `ETag`, and no `Location` header, because an entry has no address of its own; `include=dataAsset` also returns the changed data asset.
- **Change history** (`GET …/changes`, its managers, rate-limited as reading people is): every material change and action, newest first, 10 a page (`page[size]` 1 to 100), with page links. Each entry gives `changeTypeCode`, who made it (`madeByName`, read from Microsoft Entra ID, with `meta.madeByDirectoryStatus`), the role they acted in (`madeByRoleCode`: `CATALOGUE_ADMINISTRATOR`, `DATA_STEWARD`, or `SYSTEM` when the service made the change itself, such as when it added a starting record; a `SYSTEM` entry has `madeByName: null` and `meta.madeByDirectoryStatus: notApplicable`, and is never looked up in Microsoft Entra ID, and users can never act as `SYSTEM`), when (`meta.systemCreatedDateTime`), and each changed member (`attributeChanges`) and list item (`itemChanges`, each with an `itemName` such as "Data Steward Example Steward, from 2026-01-01" or "Replaced by DA11112") with its old and new values. Codes, internal IDs and people are shown as names (A9): a code with no name as the code, and a record or person whose name can't be read as "Name not available". If Microsoft Entra ID can't be reached, the history is still shown, without names.
- Each data asset created, changed or deleted logs one line (`Data asset created`, `Data asset changed` or `Data asset deleted`) with its identifier in `dataAsset.id`, never its title, and sends one [audit event](#audit-events) with who did it and the role they acted in (`DATA_STEWARD` when creating; `CATALOGUE_ADMINISTRATOR` for an administrator otherwise), and for a creation or a material change the names of the members it set in `change.memberNames` (with `publicationState` when it went back to Draft).
- A change history entry (`dataAssetChanges`) holds the kind of change, who made it (`systemCreatedByUserId`), the role they acted in (`madeByRoleCode`), when, each changed member with its full old and new values (`attributeChanges`), and each list item added, removed, changed or withdrawn (`itemChanges`), with people by internal ID only (A9). [src/routes/v1/data-asset-changes.js](./src/routes/v1/data-asset-changes.js) shows it.

### Reference data

[src/routes/v1/reference-data.js](./src/routes/v1/reference-data.js) serves the reference lists that give every code its name.

| Lists                                                                                                                                                                                                                                                                                                                                                     | Read                            | Add a value                                                        |
| :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------ | :----------------------------------------------------------------- |
| 13 held in the database: `/v1/organisation-types`, `/v1/data-asset-types`, `/v1/domains`, `/v1/data-asset-lifecycle-states`, `/v1/publication-states`, `/v1/categories`, `/v1/jurisdictions`, `/v1/data-asset-governance-roles`, `/v1/distribution-types`, `/v1/access-methods`, `/v1/distribution-formats`, `/v1/authentication-methods`, `/v1/licences` | By name, A to Z ignoring case   | `POST`, catalogue administrators only, rate-limited as a change    |
| 3 code lists held in code: `/v1/update-frequencies`, `/v1/relationship-types`, `/v1/security-classifications`                                                                                                                                                                                                                                             | In the order their stories give | Never: a new release changes them, and `POST` gets 404 `NOT_FOUND` |

- Each value is a resource whose `id` is its code, with no address of its own, so no `links.self` and no `Location` header on a 201. Values in the database also carry `meta.systemCreatedDateTime`.
- List responses are sent with `Cache-Control: public, max-age=300`, because they change rarely, are the same for everyone and hold nothing personal, and with `Vary: Authorization`, so a shared cache never gives one to a request without a token. They're the only responses that are cacheable: their errors, and a 201 from adding a value, are `no-store`.
- A list sends at most 1,000 values. Lists hold tens, so if one ever reaches that, a warning names it.
- Each value added logs one line (`Reference value added`) with the list and the code, never the name or description. Who added it is saved with the value (`systemCreatedByUserId`), but not logged: a user's Entra Object ID goes in security events only (BQ25). It also sends one [audit event](#audit-events), which holds who added it.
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
- Each organisation created or changed logs one line (`Organisation created` or `Organisation changed`, both with ECS `event.type` `change`, told apart by `event.action`) with its ID, never its name or what was typed. Who created and last changed it are saved with it (`systemCreatedByUserId` and `systemUpdatedByUserId`), but not logged or returned. Each also sends one [audit event](#audit-events), which holds who saved it.

### Delivery groups

[src/routes/v1/delivery-groups.js](./src/routes/v1/delivery-groups.js) serves the delivery groups that support data assets, each within an organisation (S04). Everyone with a catalogue role can list and read them. Only a catalogue administrator can create them and change them, rate-limited as a change. They're never deleted in Phase 1, so there's no `DELETE`.

- A delivery group has a `name` (needed) and a `description`, and the relationship `organisation` (needed to create one). Its `meta` has its system attributes, and its `ETag` is its revision.
- Names are unique ignoring case, across every organisation, also on a rename (409 `NAME_IN_USE`). The unique index decides when 2 saves of the same name happen at once.
- The organisation must exist: a linkage `id` that isn't a UUID counts as one that doesn't (404 `UNKNOWN_ORGANISATION`: "the Organisation does not exist"). It's checked before the name, as the rules order them. An organisation can have any number of delivery groups, or none.
- `PATCH` sends only the members to change. `null` removes the description. The name can't be removed: `null`, or a blank name, gets 400 `REQUIRED`. The organisation never changes: a change that sends it, even unchanged, gets 403 `READ_ONLY`. Saving the values it already has changes nothing, and keeps the revision (D40).
- A `PATCH` is checked in this order: the body's shape (400, by Hapi), the delivery group exists (404), its revision (428 or 412), the body's `type` and `id` (409 `ID_MISMATCH`), the organisation not sent (403 `READ_ONLY`), whether it changes anything (if not, 200 with the delivery group as it is), then the name (409).
- Data assets link to a delivery group by its internal ID, so a rename keeps every link (S07).
- Each delivery group created or changed logs one line (`Delivery group created` or `Delivery group changed`) with its ID in `deliveryGroup.id`, never its name or what was typed. Who created and last changed it are saved with it, but not logged or returned. Each also sends one [audit event](#audit-events).

### People

[src/routes/v1/people.js](./src/routes/v1/people.js) and [src/routes/v1/directory-users.js](./src/routes/v1/directory-users.js) serve the people that governance roles are assigned to (S03). A person is registered from Microsoft Entra ID, and the catalogue stores only their Entra Object ID and their organisation: their name and email address are read from Entra ID when they're shown, and never stored. How the service reads Entra ID is under [People from Microsoft Entra ID](#people-from-microsoft-entra-id).

- **Register a person** (`POST /v1/people`, catalogue administrators, rate-limited as a change): the attribute `entraObjectId` (a lower-case GUID, else 400 `INVALID_FORMAT`) and the relationship `organisation`, both needed (400 `REQUIRED`). They're checked in this order: the organisation exists (404 `UNKNOWN_ORGANISATION`), the person isn't registered yet (409 `PERSON_ALREADY_REGISTERED`, also when 2 registrations happen at once), then Entra ID knows them (422 `PERSON_NOT_IN_DIRECTORY`). If Entra ID can't be reached, it fails closed with 503 `DIRECTORY_UNAVAILABLE`. The 201 has a `Location` header. People are never changed or deleted in Phase 1, so a person has no `ETag`.
- **List, read and search** (`GET /v1/people`, `GET /v1/people/{personId}` and `POST /v1/people/searches`, data stewards and administrators): each person has `name` and `emailAddressReference` from Entra ID and the relationship `organisation`, so people with the same name can be told apart (A4). `include=organisation` adds their organisations to `included`. Only catalogue administrators get `entraObjectId`. People are listed by Entra Object ID, not by name, because names aren't stored. `meta.directoryStatus` is `found`, `notFound` (Entra ID no longer knows them, such as someone who has left) or `unavailable` (Entra ID couldn't be reached): then `name` and `emailAddressReference` are `null`, and the list still works.
- **Search for registered people** (`POST /v1/people/searches`): `searchText` in a `peopleSearches` body. Names aren't stored, so the search runs in Entra ID (the first 5 pages of 999 matches), then keeps the registered people. It fails with 503 `DIRECTORY_UNAVAILABLE` rather than wrongly finding no one, and logs a warning (`PEOPLE_SEARCH_INCOMPLETE`, without the words) if Entra ID had more matches than it read. Pages come with `page[number]` and `page[size]` on the same POST, and `meta`, but no page links.
- **Search the directory** (`POST /v1/directory-users/searches`, catalogue administrators): `searchText` in a `directoryUserSearches` body. At most 25 users, each with their Object ID as `id`, `name`, and `emailAddressReference` when Entra ID has one. A user with no display name is left out. Nothing is saved. 503 `DIRECTORY_UNAVAILABLE` if Entra ID can't be reached.
- **Search text** is sent by POST, so a name never appears in an address, which CDP's proxies log in full (BD17). It's letters, combining marks, digits, spaces, full stops, apostrophes and hyphens (else 400 `INVALID_FORMAT`), trimmed with runs of spaces made single and normalised to Unicode NFC, then at least 2 characters (400 `SEARCH_TERMS_TOO_SHORT`: "Enter at least 2 characters") and at most 100 (400 `SEARCH_TERMS_TOO_LONG`), and never more than 200 as sent. A name matches when it has a word starting with each search word. A word with no letter or digit, such as a hyphen between names, is left out (text that leaves fewer than 2 characters to search for is too short), and only the first 10 words are used.
- Reading people's names is rate-limited for each user, as `peopleSearches`.
- Each person registered logs one line (`Person registered`) with their internal ID in `person.id`: never their Entra Object ID, name or email address. It also sends one [audit event](#audit-events).
- Every response that gives people's names or email addresses records, in the CDP audit stream, who received them (the user's Entra Object ID) and whose they were (registered people by internal ID, directory users by Object ID), never the details: see [Logging](#logging).

### Keywords

[src/routes/v1/keywords.js](./src/routes/v1/keywords.js) serves the keywords that describe data assets (S14). Data stewards and catalogue administrators list them and find or add them. Keywords are never changed or removed in Phase 1, so a keyword has no `ETag`, and no address of its own.

- **List** (`GET /v1/keywords`, rate-limited as a search): by name, A to Z ignoring case, 10 a page. `filter[search]` (at most 200 characters, trimmed and normalised to NFC) lists only those whose name starts with it, ignoring case, for suggestions. It's compared as text, never as a pattern, with the unique name index's collation, so the index serves the search and case is ignored as finding a keyword by name ignores it. The collation compares base letters before accents, so accents in the text are matched loosely: `cafe` suggests "Café crème". Its page links keep it.
- **Find or add** (`POST /v1/keywords`, with its own rate limit, `keywords`, because one keywords save can add up to 30): the attribute `name` (needed, at most 200 characters, trimmed and normalised to NFC) and `languageCode` (`en`, `cy`, `gd` or `ga`, else 400 `UNKNOWN_LANGUAGE`; `en` when it isn't sent). If a keyword has the name, ignoring case, the answer is 200 with it, keeping its own name and language, so "cattle" reuses "Cattle" (Q18, Q19). Otherwise it's added: 201, with no `Location` header. When 2 people add the same new keyword at once, the unique index refuses one, which then reads and returns the other's, with 200 (A6).
- Each keyword added logs one line (`Keyword added`) with its ID in `keyword.id`, never its name, and sends one [audit event](#audit-events). Finding one that exists saves and records nothing.

### Information assets

[src/routes/v1/information-assets.js](./src/routes/v1/information-assets.js) serves the information assets that give data assets their security classification and retention period (S25). Data stewards and catalogue administrators list them, by name A to Z ignoring case, and add a basic one, rate-limited as a change, until Phase 1a adds owners, risks, controls and reviews. They're never changed or removed in Phase 1, and have no address of their own.

- An information asset has a `name` (at most 200 characters, unique ignoring case, else 409 `NAME_IN_USE`) and a `retentionPeriodDescription` (at most 2,000), and the relationship `securityClassification`, a code from `/v1/security-classifications` (else 404 `UNKNOWN_CODE`: `"SECRETIVE" is not a recognised Security Classification`). All 3 are needed. A 201 has no `Location` header.
- Each information asset added logs one line (`Information asset added`) with its ID in `informationAsset.id`, never its name, and sends one [audit event](#audit-events).

### Data services

[src/routes/v1/data-services.js](./src/routes/v1/data-services.js) serves the data services that deliver distributions, such as an API (S24). Data stewards and catalogue administrators list them, by title A to Z ignoring case, 10 a page, and add one, rate-limited as a change. They're never changed or removed in Phase 1 (BQ5), and have no address of their own.

- A data service has a `titleName` (at most 200 characters, unique ignoring case, else 409 `TITLE_NAME_IN_USE`; the unique index decides when 2 people add the same title at once), an optional `endpointReference` and an optional `description` (at most 2,000). Only the title is needed to save (400 `REQUIRED`, A10): the endpoint is optional from the logical model V0.11 (LDATSPR-69), and a data service without one has no `endpointReference` member. A blank endpoint counts as none. One that is sent must be an `https` or `http` address, at most 2,048 characters, else 400 `INVALID_URI` (BQ24). Service Type is dropped (Q33), so it gets 400 `UNKNOWN_MEMBER`. A 201 has no `Location` header.
- A distribution links to its data service by internal ID, with the relationship `dataService`.
- Each data service added logs one line (`Data service added`) with its ID in `dataService.id`, never its title or endpoint, and sends one [audit event](#audit-events).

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

Text is trimmed and normalised to Unicode NFC, and on a new record text that's empty once trimmed counts as not sent: a required member is then missing, and an optional one is left out. In a change to a data asset, blank optional text removes the value instead, as `null` does. Text refuses characters a person can't see, or that change how the text around them is shown, because they could hide text, make one value look like another or show it reversed (400 `INVALID_FORMAT`): control characters, format characters (Unicode `Cf`: zero-width, direction and tag characters), lone surrogates, private-use characters, line and paragraph separators, characters Unicode says are drawn as nothing (`Default_Ignorable_Code_Point`, which includes blank fillers and variation selectors), and noncharacters (`Noncharacter_Code_Point`, such as U+FFFF, which Unicode keeps for programs' own use). Only longer text (`requestFields.text`) may hold line breaks, each kept as a new line. Codes are kept exactly as sent.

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

| Kind             | Limit a minute                   | For                                                                                                           |
| :--------------- | :------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| `searches`       | `RATE_LIMIT_SEARCHES_PER_MINUTE` | Data asset and keyword searches                                                                               |
| `peopleSearches` | `RATE_LIMIT_SEARCHES_PER_MINUTE` | Listing, reading and searching for people, the directory search, and reading a data asset, counted separately |
| `changes`        | `RATE_LIMIT_CHANGES_PER_MINUTE`  | Every change, except finding or adding a keyword                                                              |
| `keywords`       | `RATE_LIMIT_KEYWORDS_PER_MINUTE` | Finding or adding a keyword (`POST /v1/keywords`): one keywords save can add up to 30 (A8)                    |

Every route that changes data (any method other than GET, HEAD or OPTIONS) must name a kind. Over the limit, the user gets 429 `TOO_MANY_REQUESTS` with `Retry-After`, and a security event is logged. Counts are held in memory for the current minute only, for at most 10,000 users and kinds at once. With more than one instance, each counts on its own.

### Logging

- Each request is logged once, with the method, the route's path template (such as `/v1/data-assets/{dataAssetIdentifier}`), the status and the time taken. The address and its query string are never logged: search words go in query strings. `GET /health` isn't logged.
- Security events are logged at `warn` with a reason code in `event.reason` and, once a token has been accepted, the user's Entra Object ID in `user.id`, never their name or email address: every 403, with its error code (such as `FORBIDDEN`), a request that fails validation (`ERR_VALIDATION_FAILED`, with up to 10 failing paths and Joi's error types, never the value sent, and never the name of an unknown member or query parameter), a change against an old revision (`ERR_REVISION_MISMATCH`) and a rate limit reached (`ERR_RATE_LIMIT_REACHED`). Refused tokens are described under [Authentication](#authentication). Each security event, refused tokens included, is also sent to the [audit stream](#audit-events) for the Security Operations Centre, with only its reason code and, once a token has been accepted, the user's Entra Object ID (threat model SQ19).
- An unexpected error is logged once at `error` with its type, code and call stack, never its message, which can hold values from the request or the database. Hapi's own plain-text debug output to stderr is off. The same goes for a failure to start, logged at `fatal`, and an unhandled promise rejection: the process prints only a generic message to stderr.
- `trace.id` is CDP's request ID, from the `x-cdp-request-id` header. It's only logged when it's 1 to 64 letters, digits, `_` or `-`, so a caller can't put other text in the logs.
- Log objects are built from fixed fields. Never spread request data into a log call: CDP sends any line whose `log.level` is `audit` to the audit stream, so a request must never be able to set a field.
- A record created or changed through the API logs one line at `info` with `logRecordSaved` ([src/common/helpers/logging/record-saved.js](./src/common/helpers/logging/record-saved.js)): ECS `event.category` `database`, `event.type` `change`, an `event.action` such as `organisation-created`, and only the record's internal ID, such as `organisation.id`. Never its name, what was typed or who saved it. The same call sends one [audit event](#audit-events) with the same fields, plus who saved it (`user.id`, their Entra Object ID) and the role they acted in (`user.roles`, `CATALOGUE_ADMINISTRATOR` or `DATA_STEWARD`). A reference value added does the same, with `referenceValue.list` and `referenceValue.code`.
- The redaction list has no environment variable, so a setting can't turn redaction off. A test fails if one is added.
- When Microsoft Entra ID or Microsoft Graph can't be used, one line is logged at `error` (`Microsoft Entra ID could not be used`, `event.action` `microsoft-graph-request`) with only a reason code in `event.reason` (such as `ERR_GRAPH_TIMEOUT`, `ERR_GRAPH_THROTTLED`, `ERR_TOKEN_EXCHANGE_REFUSED` or `ERR_GRAPH_ADDRESS_REFUSED`), the HTTP status in `http.response.status_code` and Entra ID's or the network's error code in `error.code`. Never an address, which can hold search words, a token, a message or anything about a person. Alert on this message.
- Every response that gives people's names or email addresses sends one `Personal data provided` event to the CDP audit stream (GOV.UK API standards: "log when the data is provided and who you provide it to"): `event.action` (such as `people-listed`, `directory-searched`, or `data-asset-changes-read` and `data-asset-action-read` for the names of the people who made changes, by Entra Object ID), the user's Entra Object ID in `user.id`, and only IDs in `people.ids` or `directoryUsers.ids`.

### Audit events

[src/plugins/audit.js](./src/plugins/audit.js) sends audit events to the CDP audit stream with `@defra/cdp-auditing`, for the Security Operations Centre (API, section 9). With `LOG_FORMAT=ecs`, as in every CDP environment, the application logger, the request logger and the audit events share one destination, standard output (`setAuditDestination`), so their JSON lines never interleave. Audit events have their own `audit` level, so they're written whatever `LOG_LEVEL` is, and even with `LOG_ENABLED=false`. Only `CDP_AUDIT_ENABLED=false` turns them off, which the [start-up checks](#start-up-checks) refuse outside `local`.

The service sends:

- one event for every saved change (`auditChangeSaved`, through `logRecordSaved`): `event.action` (`data-asset-created`, `data-asset-deleted`, `data-asset-published`, `data-asset-deprecated`, `data-asset-retired`, `organisation-created`, `organisation-changed`, `delivery-group-created`, `delivery-group-changed`, `person-registered` or `reference-value-added`), the record by ID (such as `dataAsset.id`, the identifier, or `referenceValue.list` and `.code`), who saved it in `user.id` and the role they acted in in `user.roles`, and for a data asset the members it changed in `change.memberNames`
- one event for every security event (`auditSecurityEvent`): refused tokens, roles and objects, requests that fail validation, revision conflicts and rate limits reached, with only `event.reason` and, once a token has been accepted, `user.id`. Refused tokens come before sign-in, where no per-user rate limit applies, so at most 100 a minute for each reason, on each instance, are sent; every one is still logged
- one `Personal data provided` event for every response that gives people's names or email addresses (`auditPersonalData`)

Build every event with the functions in [src/common/helpers/logging/audit-events.js](./src/common/helpers/logging/audit-events.js), never by calling `audit` directly. They take only the caller's constants and IDs, so request data can't reach an event or set its `log.level`. CDP keeps audit events indefinitely and they can't be erased, so they hold IDs and codes only: never a name, an email address, typed text or a token.

### Metrics

[src/common/helpers/catalogue-metrics.js](./src/common/helpers/catalogue-metrics.js) counts, with `@defra/cdp-metrics`, each data asset published (`dataAssetPublished`) and each published data asset a material change sends back to Draft (`dataAssetReturnedToDraft`), for the service plan's measurement (section 11). Each is a count of 1 with no dimensions, so no identifier or user reaches a metric. CDP sends them to CloudWatch. `npm run dev` and the tests set `AWS_EMF_ENVIRONMENT=Local`, so they go to the console instead; never set it in a deployed environment.

### Start-up checks

The service refuses to start:

- without `ENVIRONMENT`, or with `ENVIRONMENT=local` when `NODE_ENV` is `production`
- outside `ENVIRONMENT=local`, unless `NODE_ENV` is `production`, `LOG_FORMAT` is `ecs`, `LOG_ENABLED` isn't `false`, `LOG_LEVEL` is `warn`, `info`, `debug` or `trace` (so security events are kept), and `CDP_AUDIT_ENABLED` isn't `false`
- when `NODE_ENV` is `production` and any Entra ID setting is missing
- if `MICROSOFT_GRAPH_BASE_URL` doesn't start with `https://graph.microsoft.com/` and a version, or has a query or fragment, so a Graph token can never be sent anywhere else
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
| 3 support             | `dataAssetChanges` (the change history), `identifierSequences` (the last data asset identifier issued), `databaseChanges` (the one-off data changes already applied, [ADR 0008](./docs/adr/0008-apply-one-off-data-changes-at-start-up.md))                    | The service                                                 |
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
5. applies the one-off data changes that haven't been applied yet, in order, and records each by name in `databaseChanges` ([src/database/one-off-changes.js](./src/database/one-off-changes.js), [ADR 0008](./docs/adr/0008-apply-one-off-data-changes-at-start-up.md)). A change that fails stops start-up, isn't recorded and runs again next time. A change that needs the current validators of collections whose validator MongoDB refused to update (see [If MongoDB refuses validators or transactions](#if-mongodb-refuses-validators-or-transactions)) is skipped with one warning naming it and the collections, isn't recorded, and runs on a later start. Each applied change is logged with how long it took, and a warning says when they all take more than 30 seconds. The change that adds the starting records also logs each existing record it links to
6. frees the lock. If it can't, it logs a warning, and the lock expires on its own

Each step can run again safely: a second start changes nothing. The validators are a second line of defence behind the API's validation: they check each field's type, required fields, unknown fields (also inside embedded documents), the identifier and code patterns, the code lists, lengths and list limits. A change history entry's list item changes accept only the fields that identify an item in its list (a code, an item's ID and name, a person's or organisation's internal ID, a role, dates, a relationship's target and type, and a changed distribution's members), so a person's name can never be stored there. `GET /health` never touches the database.

### Seeded values

- The 13 reference lists start with the values the Phase 1 stories give ([src/reference-data/reference-values.js](./src/reference-data/reference-values.js)), as the data architect's workbook of 8 December 2026 corrects them (15 categories, in his order). Several are proposed, and the data architect confirms them before production. Avro and Hard Copy have no media type.
- Seeding only adds a value whose code is missing, created by `system`. It never changes or removes a value, so values a catalogue administrator added survive. If an administrator already used a starting value's name with another code, that starting value is left out and a warning names it.
- The `dataAssetIdentifier` sequence starts at -1, so the first data asset is DA11111. It's never reset.
- Made-up catalogue data for local development isn't seeded here: it comes later, with its own script.

### Starting records and one-off data changes

The data architect's workbook of 8 December 2026 gives the catalogue's starting records, and workbook v0.2 of 11 December 2026 answers his open questions (LDATSPR-68 and LDATSPR-69). They're public organisational metadata, with no personal data, committed in [src/database/starting-records.js](./src/database/starting-records.js). Two one-off changes, applied once in every environment ([ADR 0008](./docs/adr/0008-apply-one-off-data-changes-at-start-up.md)), put them in place, in this order:

1. `2026-12-remove-replaced-categories` removes the categories CATTLE, PIGS and SHEEP, which `dev` had already seeded, but only a category that was seeded (created by `system`) and that no data asset uses. It logs at info which it removed and at warn which it kept, and why. No other reference value is ever removed.
2. `2026-12-add-starting-records` adds, each only if no record of its kind has the same name, ignoring case: the organisations Defra, Livestock Information Ltd (LI) and Digital, Data and Technology Services (DDTS), with their parents; the Livestock Outcome Delivery Group; the Livestock Unique Identifier Service data service, with no endpoint; the information assets Livestock Unique Identifiers, Livestock Traceability Records and Animal Disease Records; 21 keywords; and one sample data asset, "Livestock Unique Identifier Service", as a Draft with one distribution. A record that exists, whether seeded or added by a user, is never changed, and is linked to. Records are created by `system` at revision 1, through the same repositories as the API.
   - The sample data asset has **no governance assignments**, because there is no person to assign (LDATSPR-69, SQ2). A catalogue administrator manages any data asset, so they can complete it, assign a Data Owner and a Data Steward, publish it or delete it. Its change history has one CREATED entry, made by the service itself (`madeByRoleCode: SYSTEM`).
   - Workbook v0.2 gives the sample data asset its information asset, "Livestock Unique Identifiers" (OFFICIAL, retained "10 years after animal deceased"; SQ1), a valid from date of 11 December 2026, and one Data Custodian, Digital, Data and Technology Services, effective from 11 December 2026 with no end date (SQ2). It stays a Draft (SQ3). The dates are stored as the API stores business dates.
   - Workbook v0.2 drops "Livestock Traceability Records" and "Animal Disease Records" without saying why. They are **kept** until the data architect confirms (decision of 11 December 2026, LDATSPR-69).
   - If a code in the starting records isn't in the seeded lists, or a record links to a name that isn't there, the change fails with an error naming it.
   - The sample data asset links to an information asset that exists with its name only if that asset has the same security classification and retention period as the starting record. If a user added one with the same name and other values, it is kept unchanged, the sample data asset is still added **without** an information asset (a catalogue administrator can link one), and one warning names the starting record and says the classification or retention period differs, never who added the other record or its values. Start-up doesn't fail.

A deleted sample data asset is never added back, because the change is recorded. To add or correct a starting record later, add a **new** change: never edit or remove one that has run in a shared environment.

`2026-12-add-starting-records` was corrected in place for workbook v0.2 on 11 December 2026, **before its first run in any shared environment** (see the note in ADR 0008), which the ADR's rule allows. A local database that already ran it **won't get the new data**: the change is recorded, so it isn't run again, and removing only its `databaseChanges` entry would add the new information asset but skip the existing sample data asset, which would never get its link, valid from date or custodian. Either drop the local database, or delete the sample Draft data asset (through the API, as a catalogue administrator) **and** remove the `databaseChanges` entry `2026-12-add-starting-records`, then start the service again.

### Writing to the database

Routes reach MongoDB only through repositories ([src/repositories](./src/repositories)). Apart from the start-up set-up in [src/database](./src/database), nothing else queries it. The repositories share these helpers:

- `queryOptions` adds `maxTimeMS` from `MONGO_QUERY_TIMEOUT_MILLISECONDS` to every query, and `caseInsensitiveQueryOptions` and `sortedByTitleOptions` add the case-insensitive collation, so uniqueness checks and sorts by title or name use their index. `primaryQueryOptions` reads from the primary: a change reads the record it checks its revision against this way (`findOrganisation` and `findDeliveryGroup` with `{ forChange: true }`), so a secondary that's behind can't give an old revision or miss a record just added
- `updateAtRevision` saves a change only at the revision the user last read (`systemRevisionNumber`), and says whether the record was updated, not found or changed by someone else. It refuses an ID that isn't a BSON UUID, a revision that isn't a whole number, any update operator other than `$set`, `$unset`, `$inc`, `$push`, `$pull` and `$addToSet`, and any change to `_id` or the audit and revision attributes (`systemCreated…`, `systemUpdated…` and `systemRevisionNumber`)
- `createdAttributes` and `createdAndUpdatedAttributes` set the system attributes on new records
- `readPageByName` reads a page of a collection by a name or title, A to Z ignoring case, with how many records there are, and doesn't ask MongoDB for a page past the last. `shownFieldsProjection` and `onlyShownFields` read and give back only the fields the API shows, never who created or changed a record
- `listReferenceValues` and `addReferenceValue` read and add reference values, `referenceValueExists` checks a code is in its list, and `findKnownCodes` gives which of several codes it holds. They accept only a reference collection, and only that list's fields as text. A value whose code or name is in use isn't added, and the result says which, or both
- [src/repositories/organisations.js](./src/repositories/organisations.js) lists, reads, adds and changes organisations, checks a name is in use ignoring case, and reads the hierarchy. It accepts only an organisation's own fields, as text, and a parent's internal ID, and gives back only the fields the API shows. A new organisation whose name is in use isn't saved, and the result says so. A change is saved only at the revision the user last read. A change to a name in use throws MongoDB's duplicate key error (`isDuplicateKey`), because in a transaction it must abort it: the route turns it into 409 `NAME_IN_USE` once the transaction is over
- [src/repositories/delivery-groups.js](./src/repositories/delivery-groups.js) lists, reads, adds and changes delivery groups. It accepts only a delivery group's name and description, as text, and its organisation's internal ID when it's added, and gives back only the fields the API shows. A change can never set the organisation. A new delivery group whose name is in use isn't saved, and the result says so. A change is saved only at the revision the user last read, and a change to a name in use throws MongoDB's duplicate key error, which the route turns into 409 `NAME_IN_USE`
- [src/repositories/data-assets.js](./src/repositories/data-assets.js) reads a data asset by identifier, checks a title is in use ignoring case, creates a draft with its `CREATED` change history entry, and deletes a never-published draft with its change history at the revision the user last read, refusing while any data asset relates to it. It accepts only data asset identifiers, internal IDs and text, and gives back only the fields the API shows. `dataAssetLockName` names the lock on an identifier (A6). [src/repositories/data-asset-updates.js](./src/repositories/data-asset-updates.js) changes a data asset's details (`changeDataAsset`) and adds or removes its relationships, each only at the revision the user last read, with its Metadata Date and change history entries in one transaction; it sets only the fields a change may set, and the publication state only to `DRAFT`. [src/repositories/data-asset-store.js](./src/repositories/data-asset-store.js) holds what both share: the collection, the fields the API shows, what a write did (`dataAssetOutcomes`), and how a write whose commit outcome is unknown is confirmed. [src/repositories/identifier-sequences.js](./src/repositories/identifier-sequences.js) issues the next identifier's position, and [src/repositories/data-asset-changes.js](./src/repositories/data-asset-changes.js) adds and removes change history entries. `findPeople` and `findSupportingRecords` read the people, keywords, information assets and data services a data asset includes
- [src/repositories/data-asset-searches.js](./src/repositories/data-asset-searches.js) searches data assets (`searchDataAssets`) and counts facets (`countFacets`) in MongoDB aggregations, among the data assets everyone can see or those a user manages. Each search word is an anchored, escaped prefix pattern over the indexed `systemSearchWords`. It accepts only search words from `wordsOf`, codes, internal IDs and the documented sorts, and gives back only each data asset's summary. `findDeliveryGroups` and `findOrganisations` read a page's delivery groups and organisations at once
- `inTransaction` runs a check and the write it allows in one transaction, with majority reads and writes, where MongoDB runs transactions, and on its own where it doesn't. A check that reads other documents also needs a lock, because transactions only conflict when they write the same document
- `writeWithFollowUp` saves 2 writes that belong together, such as a change and its change history entry. In a transaction, reads and writes use a majority, and each commit attempt waits no longer than `MONGO_QUERY_TIMEOUT_MILLISECONDS`. If the commit's outcome is unknown (the error has MongoDB's `UnknownTransactionCommitResult` label, `isUnknownCommitOutcome`, for example after a commit attempt runs past that time or the connection drops), the error is thrown but the writes may still have been saved, so callers must never assume nothing was written. The data assets repository looks, from the primary, whether the data asset was saved or deleted: it answers as if the write succeeded only if it finds that it did, otherwise the error stands (500), and it logs a warning with `event.reason` `ERR_COMMIT_OUTCOME_UNKNOWN` either way

### If MongoDB refuses validators or transactions

CDP hasn't yet said whether the service's MongoDB user can create collections with validators or run `collMod`, or whether its MongoDB runs transactions (BQ7). The service works either way and logs which way it's working:

- **Validators refused:** a collection is created without its validator, or keeps the one it has, and one warning at start-up names each collection affected, with `event.reason` `ERR_DATABASE_VALIDATOR_REFUSED` so it can be alerted on. Only MongoDB's "unauthorised" error does this: any other error stops start-up. The API's validation still checks everything. If the service's user can create a collection with a validator but can't run `collMod`, validators stay as the first release set them, so a later release that adds a field would have its writes refused: check this when CDP answers.
- **No transactions:** the service asks MongoDB at start-up (`server.transactionsSupported`). Without transactions, `writeWithFollowUp` saves the main write first, then the follow-up. If the follow-up fails, the main write stays saved and an error is logged, and the caller still sends its audit event.

### Changing the data model, and rolling back

- Change collections, validators and indexes only in code, through a pull request. Never edit them by hand in a CDP environment.
- To change an index, add a new one with a new name: MongoDB refuses an index with an existing name and different keys or options, and start-up then fails.
- To add a starting reference value, add it to the seed list. Never change or remove one that's been seeded in a shared environment.
- **Rollback:** set-up only adds collections, indexes and missing values, and applies one-off data changes, so an older release still starts against a newer database. A one-off data change that has run isn't undone by a rollback, because it's recorded in `databaseChanges`. Validators are the exception: an older release puts back its older validator at start-up, and documents with a newer field then can't be changed. So roll back a release that changes a validator with a small forward fix that keeps the new validator, not a plain revert, and say so in its pull request.
- **Rolling back 0.19.0 is not safe: roll forward with a new one-off change instead.** An older release seeds CATTLE, PIGS and SHEEP again, because its reference list still has them, and puts back the validator that requires a data service's `endpointReference`, which the seeded Livestock Unique Identifier Service doesn't have, so that validator would refuse any write to it and any new data service without an endpoint. Fix forward: release a new version with a new one-off data change that does what is needed, never an edit to a change that has run (ADR 0008).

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
| `RATE_LIMIT_KEYWORDS_PER_MINUTE`                                                    | Keywords each user can find or add a minute on each instance                                                                                                                       | `120`                                              | No                                                               |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_ALLOWED_CLIENT_IDS`, `ENTRA_API_SCOPE` | Microsoft Entra ID, described under [Environment variables](#environment-variables)                                                                                                |                                                    | See there                                                        |
| `MICROSOFT_GRAPH_BASE_URL`                                                          | Microsoft Graph's base address. The service won't start unless it starts with `https://graph.microsoft.com/` and a version                                                         | `https://graph.microsoft.com/v1.0`                 | No                                                               |
| `MICROSOFT_GRAPH_TIMEOUT_MILLISECONDS`                                              | The longest each Microsoft Graph call may take, in milliseconds                                                                                                                    | `5000`                                             | No                                                               |
| `ENTRA_TOKEN_TIMEOUT_MILLISECONDS`                                                  | The longest the on-behalf-of exchange with Entra ID's token endpoint, and each AWS STS call for the web identity token, may take, in milliseconds                                  | `5000`                                             | No                                                               |
| `ENTRA_FEDERATED_CREDENTIAL_AUDIENCE`                                               | The audience of the AWS web identity token: the audience on the backend's federated credential                                                                                     | `api://AzureADTokenExchange`                       | No                                                               |
| `PEOPLE_CACHE_SECONDS`                                                              | How long people's names and email addresses stay in memory, in seconds: 1 to 600                                                                                                   | `600`                                              | No                                                               |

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

The validated token itself is kept in `request.auth.artifacts.accessToken`, only for the on-behalf-of exchange with
Microsoft Entra ID ([People from Microsoft Entra ID](#people-from-microsoft-entra-id)). Never log it or send it
anywhere else.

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
- **Microsoft Graph**: the delegated permission `User.ReadBasic.All`, with admin consent, and a federated credential
  for the backend's AWS role, both on the API's App Registration. See
  [Setting up an environment](#setting-up-an-environment)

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

The people API also calls Entra ID's token endpoint (`login.microsoftonline.com`), AWS STS and Microsoft Graph
(`graph.microsoft.com`). `graph.microsoft.com` isn't on CDP's default proxy allow list: it was added for this service
in `dev` on 25 November 2026, and each other environment needs it before the people API works there.

## People from Microsoft Entra ID

Registering a person checks Entra ID knows them, and people are shown with their names and email addresses from Entra
ID, so the service reads Microsoft Graph ([ADR 0005](./docs/adr/0005-read-people-from-entra-id.md)). The code is in
[src/clients](./src/clients), and [src/plugins/people-directory.js](./src/plugins/people-directory.js) gives routes
`request.peopleDirectory`, `callDirectory` and `describePeople`.

**Status:** built and tested against stubs only. The on-behalf-of exchange with a federated credential is still to be
proved by the spike [LDATSPR-61](https://eaflood.atlassian.net/browse/LDATSPR-61) in `dev`, and this isn't deployed
until it passes (BD12). If the spike proves another way, such as `@azure/identity`, only
[src/clients/entra-on-behalf-of.js](./src/clients/entra-on-behalf-of.js) and
[src/clients/web-identity.js](./src/clients/web-identity.js) change.

### The on-behalf-of exchange

The service reads Graph as the signed-in user, never as itself:

1. The auth plugin validates the user's access token first.
2. [src/clients/web-identity.js](./src/clients/web-identity.js) gets a short-lived AWS web identity token from AWS STS
   with `@defra/hapi-auth-oidc`'s `WebIdentityTokenProvider` (as the frontend does), for the audience
   `ENTRA_FEDERATED_CREDENTIAL_AUDIENCE`. That's the backend's client assertion, for the federated credential on the
   API's App Registration, so there's no client secret. The provider is made on first use, so the service starts
   without AWS credentials, and each STS call has the `ENTRA_TOKEN_TIMEOUT_MILLISECONDS` timeout.
3. [src/clients/entra-on-behalf-of.js](./src/clients/entra-on-behalf-of.js) exchanges the user's token at
   `https://login.microsoftonline.com/<ENTRA_TENANT_ID>/oauth2/v2.0/token` with Node's built-in `fetch`
   (`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`, `requested_token_use=on_behalf_of`, `client_id` is
   `ENTRA_CLIENT_ID`), for the named scope `https://graph.microsoft.com/User.ReadBasic.All`. Never `.default`, and
   never an app-only token.
4. Each user's Graph token is kept in memory for that user only, by their validated Entra Object ID, until a minute
   before it expires, for at most 1,000 users. One user's token is never used for another, and tokens are never
   logged. A Graph 401 forgets it. Calls for the same user at the same moment share one exchange.
5. The web identity token is renewed a minute before it expires, and an expired one is never sent: when STS fails, the
   library gives back its last token, which the service then treats as no token.

### Microsoft Graph

[src/clients/microsoft-graph.js](./src/clients/microsoft-graph.js) makes 3 calls, asking only for `id`, `displayName`
and `mail` (`$select`):

| Need                                       | Call                                                                                         |
| :----------------------------------------- | :------------------------------------------------------------------------------------------- |
| Check an Entra Object ID, when registering | `GET /users/{id}`                                                                            |
| Show names and email addresses             | `GET /users?$filter=id in (…)`, up to 15 IDs a call, in parallel                             |
| Search by name                             | `GET /users?$search="displayName:…"` with `ConsistencyLevel: eventual`, following next pages |

- Graph's origin, `https://graph.microsoft.com`, is a constant. Every address, including `@odata.nextLink` pages, must
  start with `MICROSOFT_GRAPH_BASE_URL` on that origin, or the call fails before the token is asked for. Redirects
  are refused.
- Entra Object IDs must be lower-case GUIDs and are encoded in addresses. Search words are limited (10 words of up to
  100 characters, and only the characters search text allows) and escaped inside quotes before they reach `$search`.
- Every call goes through the CDP proxy and has the `MICROSOFT_GRAPH_TIMEOUT_MILLISECONDS` timeout, including reading
  the body. A search's pages together have twice that. Responses are checked against a schema before use.
- A 429 makes that user's Graph calls fail at once until its `Retry-After` has passed (10 seconds if it gives none, 5
  minutes at most), without holding back other users.
- Names and email addresses are kept in memory, on each instance, for `PEOPLE_CACHE_SECONDS` (10 minutes at most),
  for at most 5,000 people, oldest dropped first. The cache is shared by every user who may read people's details
  (data stewards and administrators), who could each read them from Entra ID anyway. Someone Entra ID doesn't know is
  remembered as not found for the same time. Failures are never kept, and nothing from Graph is stored or logged.
- The Graph client's `debugLogging` isn't used: there's no Graph SDK, so nothing logs requests or responses.

### When Entra ID can't be used

- Registering a person and both name searches fail closed with 503 `DIRECTORY_UNAVAILABLE`.
- Lists and reads of people still work: each person they couldn't read has `meta.directoryStatus: unavailable` and no
  name.
- Without `ENTRA_TENANT_ID` and `ENTRA_CLIENT_ID`, such as locally, the service still starts and warns once
  (`people routes that need Microsoft Graph will return 503 DIRECTORY_UNAVAILABLE`), and no call goes out. Every
  protected route returns 401 then anyway.
- Each failure is logged with a reason code only (see [Logging](#logging)).

### Setting up an environment

These go on the API's App Registration, through CCoE, and in CDP:

- the delegated Microsoft Graph permission `User.ReadBasic.All`, with admin consent (BD8, option A)
- a federated credential for the backend, as in CDP's
  [federated credentials guide](https://github.com/DEFRA/cdp-documentation/blob/main/how-to/federated-credentials/web-identity-app-reg.md):
  scenario "Other issuer", issuer the environment's `CDP_JWT_ISSUER`, subject
  `arn:aws:iam::<AWS_ACCOUNT>:role/livestock-data-catalogue-backend`, audience `ENTRA_FEDERATED_CREDENTIAL_AUDIENCE`
  (`api://AzureADTokenExchange` by default). `CDP_JWT_ISSUER` and `AWS_ACCOUNT` are CDP's values for the
  environment: the service doesn't read them
- `graph.microsoft.com` on the environment's proxy allow list
- in `dev`, only the team's own and test accounts are registered, until the data protection lead agrees otherwise
  (BQ8)

### Personal data

- MongoDB holds each registered person's Entra Object ID and organisation only.
- Names and email addresses are read from Entra ID as the signed-in user and kept only in memory, for at most 10
  minutes and 5,000 people on each instance. They're never stored, logged or put in an address.
- The CDP audit stream records who received people's details and whose, by ID only. It's kept indefinitely.
- Reading staff names and email addresses from Entra ID is a new data flow for the DPIA and the privacy notice.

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
