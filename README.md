# livestock-data-catalogue-backend

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_livestock-data-catalogue-backend&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_livestock-data-catalogue-backend&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_livestock-data-catalogue-backend&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend)

The Livestock Data Catalogue is a service for finding, reading and managing the data assets that describe Defra's livestock data. It has two parts: a frontend and this backend.

This repository is the backend. It is the REST API that the frontend calls from its server side. It holds the catalogue in MongoDB and decides who can see and change what. Browsers never call it.

The frontend is in the [livestock-data-catalogue-ui](https://github.com/DEFRA/livestock-data-catalogue-ui) repository.

Both parts run on Defra's Core Delivery Platform (CDP). This service was created from CDP's Node.js backend template.

- [Prerequisites](#prerequisites)
- [Set-up](#set-up)
- [Running locally](#running-locally)
  - [Signing in locally](#signing-in-locally)
  - [Running with the frontend](#running-with-the-frontend)
- [Testing](#testing)
  - [Lint and format](#lint-and-format)
  - [OpenAPI and contract checks](#openapi-and-contract-checks)
- [Configuration](#configuration)
- [What the service does](#what-the-service-does)
  - [The API](#the-api)
  - [MongoDB collections](#mongodb-collections)
  - [Roles](#roles)
- [Security and personal data](#security-and-personal-data)
- [Docker](#docker)
  - [Development and production images](#development-and-production-images)
  - [Docker Compose](#docker-compose)
- [Dependabot and SonarQube Cloud](#dependabot-and-sonarqube-cloud)
- [Branching and contributing](#branching-and-contributing)
- [Licence](#licence)

## Prerequisites

You need:

- [Node.js](https://nodejs.org/) 24 or later. The exact version is in [.nvmrc](./.nvmrc). Using the Node Version Manager, [nvm](https://github.com/nvm-sh/nvm), is the easiest way to get it
- npm, which comes with Node.js
- [Docker](https://docs.docker.com/get-docker/) and Docker Compose, to run MongoDB and the local environment
- Git

The tests start their own MongoDB, so they need no database from you. Their first run downloads a MongoDB binary, so it needs network access.

To use the right Node.js version with nvm:

```bash
cd livestock-data-catalogue-backend
nvm use
```

## Set-up

Install the dependencies:

```bash
npm install
```

Install the Git hooks. The pre-commit hook runs the security audit, the format check, the linters and the tests, so a commit that would fail the pull request check fails on your machine first:

```bash
npm run setup:husky
```

Create your own `.env` file from the example:

```bash
cp .env.example .env
```

`.env.example` sets `ENVIRONMENT=local` and the other values the service needs to run on your machine. Add other variables from the [Configuration](#configuration) table only when you need them. Never commit `.env`.

## Running locally

Start MongoDB first. The service needs it:

```bash
docker compose up -d mongodb
```

Then start the service in development mode:

```bash
npm run dev
```

This starts the service on <http://localhost:3001> with `ENVIRONMENT=local`. It restarts when you change a file. It connects to MongoDB at `mongodb://127.0.0.1:27017/?directConnection=true`, unless you set `MONGO_URI`.

`GET /health` answers without a token:

```bash
curl http://localhost:3001/health
```

To debug, run `npm run dev:debug`. It waits for a debugger on port 9229.

To run in production mode, run `npm start`. Set `ENVIRONMENT` to the name of a CDP environment, such as `dev`, and set the Microsoft Entra ID variables from the [Configuration](#configuration) table. The service refuses `ENVIRONMENT=local` in production mode.

To see every npm script, run `npm run`. They are all in [package.json](./package.json).

### Signing in locally

There is no local sign-in. Every route except `GET /health` needs a Microsoft Entra ID access token and a catalogue role.

With the three Microsoft Entra ID variables unset, which is the default for `npm run dev`:

- the service starts and logs one warning
- `GET /health` still answers
- every other route returns `401`

The automated tests sign their own test tokens, so they do not need Entra ID. To call the API by hand, set `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` and `ENTRA_ALLOWED_CLIENT_IDS` in `.env` for an App Registration you have access to, and send a token for it:

```http
Authorization: Bearer <access token>
```

### Running with the frontend

The frontend calls this service at its `BACKEND_API_URL` variable. Locally, that defaults to `http://localhost:3001`, which is where `npm run dev` and Docker Compose serve this service.

1. Start this service with `npm run dev`, or run the whole environment with `docker compose up --build -d`.
2. In the `livestock-data-catalogue-ui` repository, follow its README to start the frontend, which runs on <http://localhost:3000>.

## Testing

Run the tests with coverage:

```bash
npm test
```

To run them again as you change code:

```bash
npm run test:watch
```

Coverage must stay at 90% or more for statements, branches, functions and lines. [vitest.config.js](./vitest.config.js) fails the run if it drops below that.

The tests use [Vitest](https://vitest.dev/). Each test file sits next to the code it tests, as `*.test.js`.

- The tests start MongoDB 7.0.28 as a single-node replica set, once for the whole run ([.vite/mongo-memory-server.js](./.vite/mongo-memory-server.js)). Code can use transactions, as it can on CDP.
- Every test file shares that replica set. Database tests use a database of their own from [test/helpers/test-database.js](./test/helpers/test-database.js) and drop it when they finish.
- [test/helpers](./test/helpers) also has test-signed Entra ID tokens, a stub of Microsoft Graph, builders for catalogue records, and the OpenAPI response checks.

### Lint and format

Check the code with ESLint ([neostandard](https://github.com/neostandard/neostandard)) and Prettier:

```bash
npm run lint
npm run format:check
```

Fix what they can fix:

```bash
npm run lint:fix
npm run format
```

If you have trouble with line breaks on Windows, set Git not to convert them:

```bash
git config --global core.autocrlf false
```

### OpenAPI and contract checks

The API's contract is the OpenAPI 3.1 document [openapi/openapi.yaml](./openapi/openapi.yaml). Change the document first, in the same pull request as the code.

Lint the document with [Redocly CLI](https://redocly.com/docs/cli/):

```bash
npm run lint:openapi
```

It must report no errors and no warnings. [redocly.yaml](./redocly.yaml) sets the rules, and [.redocly.lint-ignore.yaml](./.redocly.lint-ignore.yaml) lists each place where a rule is knowingly not met. Do not add to it to hide a problem: fix the document.

Tests hold the service to the document:

- [src/routes/openapi-contract.test.js](./src/routes/openapi-contract.test.js) fails if Hapi registers a route the document does not have, or the document has an operation that is not registered. It also checks that each route admits the roles its operation lists.
- `expectResponseToMatchOpenApi` in [test/helpers/openapi.js](./test/helpers/openapi.js) checks a response's status, media type and body against the documented response. Use it in every route test.
- [src/routes/authorisation.test.js](./src/routes/authorisation.test.js) checks that every route refuses a request with no token, and a user with no catalogue role.

The pre-commit hook and the pull request check run all of these.

## Configuration

Every setting is an environment variable, read and checked by [src/config.js](./src/config.js). The service refuses to start if a value is not valid.

None of these variables is a secret, so the service has no CDP Portal secrets. Set the values for each CDP environment in [cdp-app-config](https://github.com/DEFRA/cdp-app-config). For local development, put them in `.env`. Use placeholders in documents and never commit real values.

| Name                                   | Purpose                                                                                                                       | Default                                            | Required                            |
| :------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------- | :---------------------------------- |
| `ENVIRONMENT`                          | The CDP environment, such as `dev` or `prod`, or `local`. The service refuses to start without it                             | None                                               | Yes                                 |
| `NODE_ENV`                             | Must be `production` outside `local`. The container image sets it                                                             | None                                               | Yes outside `local`                 |
| `PORT`                                 | The port to listen on                                                                                                         | `3001`                                             | No                                  |
| `HOST`                                 | The IP address to bind                                                                                                        | `0.0.0.0`                                          | No                                  |
| `SERVICE_VERSION`                      | The service version. CDP injects it into the container                                                                        | None                                               | No                                  |
| `LOG_ENABLED`                          | Turns logging on or off. It cannot be `false` outside `local`                                                                 | `true`, except in tests                            | No                                  |
| `LOG_LEVEL`                            | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. Outside `local` it must be `warn`, `info`, `debug` or `trace` | `info`                                             | No                                  |
| `LOG_FORMAT`                           | `ecs` or `pino-pretty`. It must be `ecs` outside `local`                                                                      | `ecs` in production, otherwise `pino-pretty`       | No                                  |
| `CDP_AUDIT_ENABLED`                    | Turns CDP audit events on or off. It cannot be `false` outside `local`                                                        | `true`                                             | No                                  |
| `MONGO_URI`                            | The MongoDB connection string                                                                                                 | `mongodb://127.0.0.1:27017/?directConnection=true` | Set by CDP                          |
| `MONGO_DATABASE`                       | The MongoDB database name                                                                                                     | `livestock-data-catalogue-backend`                 | No                                  |
| `MONGO_QUERY_TIMEOUT_MILLISECONDS`     | The longest a query may run, and a transaction commit may wait, in milliseconds                                               | `5000`                                             | No                                  |
| `MONGO_RETRY_WRITES`                   | Turns MongoDB write retries on or off. Overrides the connection string when set                                               | None                                               | No                                  |
| `MONGO_READ_PREFERENCE`                | MongoDB read preference: `primary`, `primaryPreferred`, `secondary`, `secondaryPreferred` or `nearest`                        | None                                               | No                                  |
| `HTTP_PROXY`                           | The CDP forward proxy address. CDP sets it                                                                                    | None                                               | Set by CDP                          |
| `TRACING_HEADER`                       | The name of the CDP request ID header                                                                                         | `x-cdp-request-id`                                 | No                                  |
| `RATE_LIMIT_SEARCHES_PER_MINUTE`       | How many searches, and separately people searches, each user can make a minute on each instance                               | `60`                                               | No                                  |
| `RATE_LIMIT_CHANGES_PER_MINUTE`        | How many changes each user can make a minute on each instance                                                                 | `30`                                               | No                                  |
| `RATE_LIMIT_KEYWORDS_PER_MINUTE`       | How many keywords each user can find or add a minute on each instance                                                         | `120`                                              | No                                  |
| `ENTRA_TENANT_ID`                      | The ID of the Microsoft Entra ID tenant that issues access tokens (a GUID)                                                    | Empty                                              | Yes when `NODE_ENV` is `production` |
| `ENTRA_CLIENT_ID`                      | The ID of the API's App Registration (a GUID)                                                                                 | Empty                                              | Yes when `NODE_ENV` is `production` |
| `ENTRA_ALLOWED_CLIENT_IDS`             | The IDs of the App Registrations allowed to call the API, separated by commas: the frontend's (GUIDs)                         | Empty                                              | Yes when `NODE_ENV` is `production` |
| `ENTRA_API_SCOPE`                      | The delegated scope a token must grant, as a name, not a full address                                                         | `access_as_user`                                   | No                                  |
| `ENTRA_FEDERATED_CREDENTIAL_AUDIENCE`  | The audience of the web identity token that proves this service's identity to Entra ID                                        | `api://AzureADTokenExchange`                       | No                                  |
| `ENTRA_TOKEN_TIMEOUT_MILLISECONDS`     | The longest each call to Entra ID's token endpoint, or to AWS for the web identity token, may take, in milliseconds           | `5000`                                             | No                                  |
| `MICROSOFT_GRAPH_BASE_URL`             | The Microsoft Graph base address. It must be a `https://graph.microsoft.com/` address with a version                          | `https://graph.microsoft.com/v1.0`                 | No                                  |
| `MICROSOFT_GRAPH_TIMEOUT_MILLISECONDS` | The longest each Microsoft Graph call may take, in milliseconds                                                               | `5000`                                             | No                                  |
| `PEOPLE_CACHE_SECONDS`                 | How long people's names and email addresses stay in memory, in seconds, from 1 to 600                                         | `600`                                              | No                                  |

Libraries and scripts also read these. You do not normally set them yourself:

| Name                  | Purpose                                                                                                                             |
| :-------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| `AWS_EMF_ENVIRONMENT` | `npm run dev` and the tests set it to `Local`, so metrics go to the console. Never set it in a deployed environment                 |
| `AWS_*`               | AWS credentials and region. CDP provides them. [compose/aws.env](./compose/aws.env) sets test values for the local AWS emulator     |
| `NODE_USE_ENV_PROXY`  | Makes Node.js `fetch` use the CDP proxy. Set it with `HTTPS_PROXY` and `NO_PROXY` in cdp-app-config, as CDP's proxy guide describes |

## What the service does

The service owns one MongoDB database. No other service reads or writes it. Its code is in [src](./src):

- `routes` are the API's handlers, in `routes/v1`
- `domain` holds the catalogue's rules as plain functions
- `repositories` are the only code that queries MongoDB, apart from `database`
- `database` and `reference-data` create and seed the database
- `json-api` and `plugins` handle JSON:API, authentication and the checks every route shares
- `clients` call Microsoft Entra ID and Microsoft Graph

### The API

[openapi/openapi.yaml](./openapi/openapi.yaml) lists every endpoint, who can call it and what it returns. It is the place to look for the detail. In short, the API has these resource groups:

- **Health**: `GET /health`, the CDP health check, with no token
- **Signed-in user**: who the user is and which catalogue roles they have
- **Data assets**: search, browse, create, change, publish, deprecate, retire and delete data assets, and read their publication checks and change history
- **Inside a data asset**: distributions, relationships, governance assignments and data custodians
- **Supporting records**: keywords, information assets and data services
- **Organisations and delivery groups**
- **People**: registered people, and a search of Microsoft Entra ID to register them
- **Reference data**: the lists of values, such as data asset types and domains

Every address starts with `/v1`, except `GET /health`. Bodies use [JSON:API 1.1](https://jsonapi.org/format/) with the media type `application/vnd.api+json`. Every change sends the `ETag` from the last read in `If-Match`, so nobody overwrites someone else's work.

### MongoDB collections

The database is set up each time the service starts. It creates the collections, their validators and their indexes, seeds the reference lists, and applies one-off data changes once. Several instances starting together take a lock, so only one sets up at a time.

- Core collections: `dataAssets`, `organisations`, `people`, `deliveryGroups`, `dataServices`, `informationAssets` and `keywords`
- Reference lists: `organisationTypes`, `dataAssetTypes`, `domains`, `dataAssetLifecycleStates`, `publicationStates`, `categories`, `jurisdictions`, `dataAssetGovernanceRoles`, `distributionTypes`, `accessMethods`, `distributionFormats`, `authenticationMethods` and `licences`
- Support collections: `dataAssetChanges` (the change history), `identifierSequences`, `databaseChanges` (the one-off data changes already applied) and `mongo-locks`

Update frequencies, relationship types and security classifications are code lists in [src/reference-data/code-lists.js](./src/reference-data/code-lists.js), not collections.

Change collections, validators and indexes only in code, through a pull request. Never edit them by hand in a CDP environment. To change an index, add a new one with a new name.

To add or correct a starting record or value, add a new one-off change in [src/database](./src/database). Never edit a change that has already run in a shared environment.

### Roles

Roles come from the API's App Registration, in the token's `roles` claim. Every route except `GET /health` names the roles it admits. [src/common/constants/roles.js](./src/common/constants/roles.js) holds their names.

| Role            | What it may do                                                                                                                                                                                |
| :-------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CatalogueUser` | Search and read published and deprecated data assets, and read the reference lists, organisations and delivery groups                                                                         |
| `DataSteward`   | Everything a `CatalogueUser` can do, and create draft data assets. Manage the data assets they are a current Data Steward of, and read and add keywords, information assets and data services |
| `Administrator` | Manage every data asset, including its Data Owner, Data Stewards and Data Custodians. Manage organisations, delivery groups, people and reference values                                      |
| `DataOwner`     | Nothing yet. No route admits it                                                                                                                                                               |

## Security and personal data

- The service signs users in with Microsoft Entra ID. The frontend signs the user in and sends their access token on each call.
- It checks the token and the user's role on every request, except the health check. A user with no catalogue role gets `403`.
- It rate limits each user's searches, requests that show people's details, changes and keyword requests.
- It logs ECS JSON. The logger is configured to leave out tokens, names and email addresses, and identifies users by their Microsoft Entra ID object ID.
- It sends audit events to the CDP audit stream. They are built from IDs and codes.
- For each registered person, MongoDB holds their Microsoft Entra ID object ID and organisation. It does not hold their name or email address.
- The service reads people's names and email addresses from Microsoft Entra ID through Microsoft Graph, using the signed-in user's token. It keeps them in memory only, for up to `PEOPLE_CACHE_SECONDS` (10 minutes by default), and the instance's users share them. It does not store them in the database or log them. It shows them only where the user's catalogue role allows it.

## Docker

### Development and production images

The [Dockerfile](./Dockerfile) has two targets:

- `development` runs `npm run docker:dev`, with the file watcher. [compose.yml](./compose.yml) uses it
- `production` installs only the production dependencies and runs `node src`. CDP runs it

Build the production image:

```bash
docker build --no-cache --tag livestock-data-catalogue-backend .
```

Run it:

```bash
docker run -p 3001:3001 \
  -e PORT=3001 \
  -e ENVIRONMENT=dev \
  -e MONGO_URI=<MongoDB URI> \
  -e ENTRA_TENANT_ID=<tenant GUID> \
  -e ENTRA_CLIENT_ID=<API client GUID> \
  -e ENTRA_ALLOWED_CLIENT_IDS=<frontend client GUID> \
  livestock-data-catalogue-backend
```

The image runs in production mode. It needs `ENVIRONMENT` set to the name of a CDP environment, because `local` is refused, and the Microsoft Entra ID settings. It will not start without them. MongoDB must be running, for example from Docker Compose.

### Docker Compose

[compose.yml](./compose.yml) starts a local environment:

| Service                            | What it is                                                | Port on your machine |
| :--------------------------------- | :-------------------------------------------------------- | :------------------- |
| `livestock-data-catalogue-backend` | This service, with `ENVIRONMENT=local`                    | `3001`               |
| `mongodb`                          | MongoDB 7.0.28, as a single-node replica set called `rs0` | `27017`              |
| `floci`                            | An emulator of AWS services (S3, SQS, SNS and others)     | `4566`               |

```bash
docker compose up --build -d
```

There is no Redis, because backends cannot use it on CDP.

MongoDB runs as a replica set so the service can use transactions, as it can on CDP. Its health check starts the replica set the first time, and the service waits for it. The replica set's member is called `mongodb:27017`, which only resolves inside Compose:

- the service in Compose connects with `MONGO_URI=mongodb://mongodb:27017/?replicaSet=rs0`
- from your machine, for `npm run dev` or a MongoDB client, connect with `mongodb://127.0.0.1:27017/?directConnection=true`, which is the default `MONGO_URI`

To create mock AWS resources when Floci starts, edit the scripts in `./compose/floci/start.d/`. To create MongoDB records when MongoDB starts, edit the scripts in `./compose/mongo/`.

## Dependabot and SonarQube Cloud

### Dependabot

The repository includes an example Dependabot configuration. To enable it, rename [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`.

### SonarQube Cloud

SonarQube Cloud analyses pull requests from this repository and every push to `main`. See the [project dashboard](https://sonarcloud.io/summary/new_code?id=DEFRA_livestock-data-catalogue-backend).

## Branching and contributing

The team uses GitHub flow:

1. Branch from `main`. Never commit to `main`.
2. Make one focused change, with its tests and documentation.
3. Open a pull request. The pull request check must pass. It runs the audit, the format check, the linters, the tests with coverage, a Docker build and SonarQube Cloud.
4. Get at least one approving review.
5. Squash and merge.

Set the version in `package.json` with [SemVer](https://semver.org/): a patch for a fix, a minor for a new feature, a major for a breaking change.

Do not skip the pre-commit hook. If a check fails, fix the cause.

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
