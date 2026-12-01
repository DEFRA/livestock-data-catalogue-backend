# 1. Use JSON:API for the catalogue API

- Status: proposed (BD3 and BD4). It becomes accepted when the team agrees the backend plan's decisions (step 0.1)
- Date: 1 December 2026
- Jira: [LDATSPR-12](https://eaflood.atlassian.net/browse/LDATSPR-12)

## Context

`livestock-data-catalogue-backend` serves one REST API to the catalogue's frontend, `livestock-data-catalogue-ui`, which calls it from its server side inside the Core Delivery Platform (CDP). The API needs one consistent format for resources, links between them, lists with pages, related records returned together, and errors.

- The GOV.UK API technical and data standards say to use JSON, and to use JSON:API "if your organisation does not have a format of its own". Neither Defra nor CDP specifies a JSON format.
- The same standards say to check for an existing API before building one, and to write the OpenAPI document before the code.

**Check for an existing API (1 December 2026).**

- **UK API Catalogue:** we searched its published data (`co-cddo/api-catalogue`, 231 APIs, last updated 4 August 2026). The Defra group's entries are 10 Environment Agency APIs (such as flood monitoring and water quality), Defra's UK-AIR Sensor Observation Service and the Cefas Data Portal APIs. None describes livestock data assets, and none offers a catalogue with draft and publication states, Data Owners, Data Stewards and Data Custodians. The data.gov.uk API publishes metadata about open datasets. The catalogue's records are internal, include drafts and governance, and aren't open data, so it doesn't meet the need.
- **Defra's own catalogues:** the discovery work found that this metadata is held today in spreadsheets and Confluence, not behind an API. CDP's API Hub can only be searched from inside the CDP Portal, so the data architect is asked to confirm that no Defra catalogue already offers this before the API goes to production.

## Decision

The catalogue API uses JSON:API 1.1 for every request and response body, with the media type `application/vnd.api+json`. Addresses start with `/v1` and are lower case with hyphens. Member names are the camelCase logical names of the Phase 1 logical data model V0.11. The OpenAPI 3.1 document, [`openapi/openapi.yaml`](../../openapi/openapi.yaml), is written first and is the contract.

In detail:

- A link to another record or a reference value is a relationship, not an attribute, as JSON:API asks. Domain Code is the relationship `domain`, with linkage `{ "type": "domains", "id": "ANIMAL" }`.
- System attributes and the user's permissions are in each resource's `meta`.
- Errors are JSON:API error objects with a stable `code`, and the frontend decides by the code, never by the status alone.
- The version is in the address. It changes only for a breaking change. `GET /health` stays unversioned, for CDP.
- No JSON:API library: small helpers write resources and errors, and Joi validates requests (BD14).
- The document is linted with Redocly CLI in the pre-commit hook and the pull request check. Tests in later pull requests keep the routes and responses in step with it.

## Consequences

Good:

- One well-documented format, recommended by the government standard, for resources, relationships, `include`, pages and errors. We don't design our own.
- Relationships make links explicit, so renaming a record never changes the documents that link to it (ADR 0002).
- Stable error codes let the frontend show the GOV.UK error message for each case.

Bad:

- JSON:API bodies are longer than plain JSON, and every client must send and accept the media type.
- Some of our needs go beyond the specification, or bend it. Each is deliberate and documented in the OpenAPI document:
  - `meta.permissions` on each data asset, `meta.returnedToDraft` on every change inside one, `meta.member` on publication check errors, the shared entity tag, and refusing `If-Match: *` and lists of tags (ADR 0003)
  - the actions (`publications`, `deprecations` and `retirements`) return the change history entry they saved (`dataAssetChanges`), and changing the Data Owner (`dataOwnerChanges`) returns the new assignment, not a resource of the type that was sent
  - the people and directory searches are POSTs that save nothing and answer 200, so names never appear in an address, which CDP's proxies log in full
  - `POST /v1/keywords` answers 200 with the existing keyword when one has the name, so a keyword is found or added in one request
  - deleting a distribution or a relationship answers 200 with `meta.returnedToDraft`, not 204
  - a new reference value's code is sent as the attribute `code`, because client-generated IDs are refused, and becomes its `id`
  - a data asset relationship keeps V0.11's Target Resource Identifier as the attribute `targetResourceIdentifier`, because it holds either a data asset's identifier or an `https` address; for a data asset, the relationship `target` links to it too
  - the 401 response's error has no `code`: the `WWW-Authenticate` header carries the RFC 6750 error, and the reason is never given
  - the extensions `x-roles`, `x-route-roles`, `x-requires-manager`, `x-material` and `x-error-codes`
- Without a library, the helpers are ours to test and maintain.

## Alternatives considered

- **Plain JSON with our own envelope.** Simpler bodies, but we'd design and document our own rules for links, pages, includes and errors, which the standards advise against when JSON:API fits.
- **GraphQL.** Flexible queries, but the standards prefer REST unless there's a clear case for GraphQL. There's one client, with known needs, and GraphQL makes per-object authorisation, caching and rate limiting harder.
- **OData or HAL.** Less used across government than JSON:API, and not named by the standards.

## Sources

- [GOV.UK API technical and data standards](https://www.gov.uk/guidance/gds-api-technical-and-data-standards)
- [JSON:API 1.1](https://jsonapi.org/format/) and its [recommendations](https://jsonapi.org/recommendations/)
- [UK API Catalogue](https://www.api.gov.uk/#uk-public-sector-apis) and its [published data](https://github.com/co-cddo/api-catalogue)
- [Describing RESTful APIs with OpenAPI 3](https://www.gov.uk/government/publications/recommended-open-standards-for-government/describing-restful-apis-with-openapi-3)
- [CDP: APIs](https://github.com/DEFRA/cdp-documentation/blob/main/how-to/apis.md)
- Backend plan: decisions BD3, BD4 and BD14, and the API design, section 2
