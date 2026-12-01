# 5. Read people's names from Microsoft Entra ID

- Status: proposed. Needs the security reviewer, the Cloud Centre of Excellence (CCoE) and the architect to agree (BD8), and the on-behalf-of spike ([LDATSPR-61](https://eaflood.atlassian.net/browse/LDATSPR-61)) to pass in `dev` before B7 is deployed. Built as option A in B7 and tested against stubs only (BD12)
- Date: 1 December 2026, updated with the decision as built on 1 December 2026
- Jira: [LDATSPR-12](https://eaflood.atlassian.net/browse/LDATSPR-12), built in [LDATSPR-18](https://eaflood.atlassian.net/browse/LDATSPR-18)

## Context

S03, updated on 20 November 2026, and the data architect's answer Q34 change how the catalogue holds people:

- a catalogue administrator registers a person **from Microsoft Entra ID**, and the catalogue stores only their Entra Object ID and organisation
- an Object ID that Entra ID doesn't know is refused
- the catalogue **shows their name from Entra ID**

So the backend must read the directory. The check on registration must happen on the server, so it fails closed, and the frontend's App Registration has only `User.Read`, which reads the signed-in user's own profile and nobody else's. The backend needs 3 Microsoft Graph calls:

| Need                                       | Graph call                                                          | Triggered by                                           |
| ------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------ |
| Search for someone to register             | `GET /users` with `$search` on the display name, at most 25 results | `POST /v1/directory-users/searches` (administrators)   |
| Check an Object ID exists when registering | `GET /users/{id}`                                                   | `POST /v1/people` (administrators)                     |
| Show names and email addresses             | `GET /users` with `$filter=id in (…)`, up to 15 IDs a call          | Any response that shows people, and the change history |

Microsoft's documentation (read on 25 November 2026) gives 2 ways to get the permission:

- **Option A: delegated `User.ReadBasic.All`, through the on-behalf-of flow.** The backend exchanges the user's access token for a Graph token. It's the least privilege Microsoft lists for "List users" with delegated access, and it reads only basic profiles (name, email address, photo), as the signed-in user. The backend needs its own credential for the exchange: a federated credential for its AWS role, so there's no secret to store or rotate. Microsoft documents the on-behalf-of client assertion with a certificate, and CDP documents federated credentials with the client credentials flow, so whether the 2 work together has to be proved.
- **Option B: application `User.Read.All`, through client credentials,** with the same federated credential. It's CDP's documented pattern for Microsoft Graph, but it's the least privilege Microsoft lists for application access, and it reads full profiles of every user, at any time, with no signed-in user.

## Decision

We propose option A: the backend reads people from Microsoft Graph with delegated `User.ReadBasic.All`, through the on-behalf-of flow, using a federated credential for its AWS role. A short spike in `dev` (LDATSPR-61) proves the exchange before B7 is deployed. If it doesn't work, the security reviewer and CCoE choose between option B and a certificate.

Either way:

- Graph is asked only for `id`, `displayName` and `mail` (`$select`), nothing else.
- Nothing from Graph is stored in MongoDB or written to logs. A short in-memory cache (proposed 10 minutes, with a maximum size, on each instance) stops repeated calls on busy pages.
- Calls go through the CDP proxy, with a 5-second timeout, and non-2xx responses are handled, including throttling (429 with `Retry-After`). `graph.microsoft.com` was added to the proxy allow list for `dev` on 25 November 2026. The other environments follow after B7 works in `dev`.
- Graph's origin is a constant, `https://graph.microsoft.com`, not a setting. Every Graph address, including the next page's, is compared with it before the token is sent.
- The on-behalf-of token is cached for each user, never shared between users and never logged. It's asked for with the named scope `https://graph.microsoft.com/User.ReadBasic.All`, not `.default`.
- **If Graph can't be reached:** registering a person fails with 503 `DIRECTORY_UNAVAILABLE`, because S03's check can't be skipped. Responses that only show people still work: each person comes back with `meta.directoryStatus: unavailable` and no name. Someone Entra ID no longer knows comes back with `meta.directoryStatus: notFound`.
- People are searched with POST, so names never appear in an address, which CDP's proxies log in full (BD17).
- Each response that includes names or email addresses records who received them, and which people by ID, in the audit stream (GOV.UK API standards).

## As built (B7)

Option A is built, behind small modules, so the spike can change how the token is got without changing the rest:

- **Web identity token:** [src/clients/web-identity.js](../../src/clients/web-identity.js) uses `@defra/hapi-auth-oidc`'s `WebIdentityTokenProvider` (0.6.1, as the frontend), for the audience `ENTRA_FEDERATED_CREDENTIAL_AUDIENCE`. Its own STS client has no timeout, so each STS call it makes is given `ENTRA_TOKEN_TIMEOUT_MILLISECONDS`. It's made on first use, so the service starts without AWS credentials. It renews the token a minute before it expires, and an expired token (which the library gives back when STS fails) is never sent.
- **On-behalf-of exchange:** [src/clients/entra-on-behalf-of.js](../../src/clients/entra-on-behalf-of.js) posts to Entra ID's v2.0 token endpoint with Node's built-in `fetch`, not `@azure/identity`, which isn't added unless the spike shows it's needed. It runs only after the user's access token is validated (the auth plugin keeps the token in `request.auth.artifacts`), asks for `https://graph.microsoft.com/User.ReadBasic.All` by name, never `.default`, and never asks for an app-only token. Each user's Graph token is kept for that user only, by their validated Entra Object ID, until a minute before it expires, for at most 1,000 users, and never logged. Calls for the same user at the same moment share one exchange.
- **Graph:** [src/clients/microsoft-graph.js](../../src/clients/microsoft-graph.js) has no Graph SDK, so there's no `debugLogging` to turn on. Every address, including `@odata.nextLink`, must start with `MICROSOFT_GRAPH_BASE_URL` on the constant origin `https://graph.microsoft.com`, checked before the token is asked for, and the service won't start if the setting is anywhere else. Redirects are refused. Entra Object IDs must be lower-case GUIDs and are encoded; search words are limited and escaped inside quotes. Responses are checked against a schema. A 429 stops that user's Graph calls until its `Retry-After` has passed, without holding back other users, and a search's pages together have twice one call's timeout.
- **Name cache:** [src/clients/people-directory.js](../../src/clients/people-directory.js) keeps names and email addresses for `PEOPLE_CACHE_SECONDS` (600 at most) and for at most 5,000 people, on each instance. Failures aren't kept. It's shared by every user who may read people's details: data stewards and administrators, who could each read the same names from Entra ID with `User.ReadBasic.All`. Revisit this before names are shown to catalogue users (B8), or if guest accounts are ever given a role.
- **Registered people search:** names aren't stored, so `POST /v1/people/searches` searches Entra ID (up to 5 pages of 999 matches) and keeps the registered people. If Entra ID had more matches, a warning is logged without the words. It fails with 503 rather than finding no one.
- **"Personal data provided":** sent to the CDP audit stream with `@defra/cdp-auditing`'s `audit`, with IDs only. The audit plugin in B8 takes it over, with one shared log destination.
- **Failures** are logged with a reason code, the HTTP status and an error code only.

The spike (LDATSPR-61) must also confirm that AWS STS is reached from the service, through the proxy or directly, with the SDK client that `@defra/hapi-auth-oidc` makes.

## Consequences

Good:

- The catalogue holds the least personal data: an Object ID and an organisation for each person (UK GDPR data minimisation).
- Names are always current, and someone who leaves Defra stops being shown by name.
- With option A, the backend can only read what the signed-in user could read, only while they're using the service, and only basic profiles.

Bad:

- Every page that shows people depends on Microsoft Graph. The cache and the `directoryStatus` fallback limit the effect when it's slow or down, but registering people stops while it's unreachable.
- Option A isn't proved yet with a federated credential. Until the spike passes, B7's Graph client is built and tested against stubs only, and isn't deployed.
- Names aren't stored, so the people list is in Entra Object ID order, not by name, and the registered people search depends on Entra ID's own search.
- The audit stream keeps who received people's details, by ID, indefinitely, and the name cache holds names and email addresses in memory: both are for the DPIA and the privacy notice.
- Reading staff names from Entra ID is a new data flow. The data protection lead is told, for the DPIA and the privacy notice, and the Entra ID App Registration request asks for the permission and the federated credential before it's sent.

## Alternatives considered

- **Option B, application `User.Read.All`.** CDP's documented pattern, but far broader access than the need. Kept as the fallback.
- **Store names and email addresses in the catalogue.** Simple to show, but against S03 and Q34, and the copies would go out of date and hold more personal data.
- **Let the frontend read Graph.** The registration check must fail closed on the server, and the frontend's `User.Read` can't read other people.

## Sources

- Microsoft Graph [List users](https://learn.microsoft.com/en-us/graph/api/user-list?view=graph-rest-1.0) and [Get user](https://learn.microsoft.com/en-us/graph/api/user-get?view=graph-rest-1.0) permissions, and the [on-behalf-of flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow)
- [CDP: proxy](https://github.com/DEFRA/cdp-documentation/blob/main/how-to/proxy.md) and [federated credentials](https://github.com/DEFRA/cdp-documentation/blob/main/faq/federated-credentials-faq.md)
- [GOV.UK API technical and data standards](https://www.gov.uk/guidance/gds-api-technical-and-data-standards) (logging when personal data is provided)
- Story S03 and the data architect's answer Q34 on [LDAT-252](https://eaflood.atlassian.net/browse/LDAT-252)
- Backend plan: decisions BD8, BD12, BD13 and BD17, step 0.8, question BQ18, and the API design (section 7)
