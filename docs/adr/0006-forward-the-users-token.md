# 6. Forward the signed-in user's access token to the API

- Status: proposed (BD5). It becomes accepted when the team agrees the backend plan's decisions (step 0.1). Whether CDP service-to-service authentication is added as well is the threat model's SQ12, decided by the security reviewer after the IT Health Check
- Date: 1 December 2026
- Jira: [LDATSPR-13](https://eaflood.atlassian.net/browse/LDATSPR-13)

## Context

The catalogue's frontend, `livestock-data-catalogue-ui`, calls this API from its server side inside the Core Delivery Platform (CDP). Browsers never call the API. Every route except `GET /health` must know who the user is and which catalogue roles they have, so it can check what they may read and change, and record who changed what.

The frontend signs staff in with Microsoft Entra ID, using the authorisation code flow with PKCE, as the GOV.UK API technical and data standards ask for "when a user accesses your API … through a web application". LDATSPR-8 built the sign-in, and the backend's check of the user's access token. There are two App Registrations (BD13): the UI's, and the API's, which holds the app roles (`CatalogueUser`, `DataSteward`, `Administrator` and `DataOwner`).

There are two ways the frontend can tell the API who the user is:

- **Forward the user's own access token.** The frontend asks Entra ID for a token for the API's scope (`access_as_user`) and sends it as `Authorization: Bearer <token>`. The API checks it, and reads the user's Entra Object ID and roles from it.
- **Call as the frontend, and say who the user is.** The frontend authenticates as itself (a client credentials token, or CDP's service-to-service authentication) and sends the user's ID and roles in the request. The API trusts the frontend to have checked them.

## Decision

The frontend forwards the signed-in user's own Entra ID access token on every call, and the API checks it on every request:

- the signature, with Entra ID's published keys, fetched through the CDP proxy. `RS256` only
- the issuer: our tenant's v2.0 endpoint
- the audience: the API registration's client ID (`ENTRA_CLIENT_ID`)
- the expiry, with 15 seconds' tolerance
- the delegated scope `access_as_user`, so app-only tokens are refused
- the client the token was issued to, `azp`: one of `ENTRA_ALLOWED_CLIENT_IDS`, the UI registration's client ID. Without this check, any other app in the tenant could get a token for the API's scope and call it
- the user's Object ID (`oid`): present, and a GUID

The `roles` claim gives the user's catalogue roles. Each route names the roles it admits, or the "everyone" marker (any catalogue role), and the service refuses to start if a route other than `GET /health` doesn't (BD18). The credentials routes get hold only the Object ID and roles, never the user's name or email address.

A token that fails any check gets 401 with `WWW-Authenticate: Bearer error="invalid_token"`, and the reason is never given. If Entra ID's signing keys can't be fetched, tokens are still refused with 401 (fail closed, SQ20), and an error with only an error code is logged.

## Consequences

Good:

- The API authenticates the real user itself, rather than trusting another service's word for who they are. A fault in the frontend can't make the API act for a different user.
- The roles come straight from Entra ID, so the frontend can't give a user a role they don't have. `GET /v1/me` tells the frontend the user's roles, because with two registrations its own sign-in token has none (BD16).
- Each change records the real user's Object ID, as the change history and audit events need (BD6).
- The backend can later exchange the user's token for a Microsoft Graph token on their behalf (the on-behalf-of flow, BD8), reading only what the user could read.

Bad:

- Removing someone from a role, or from the group that gives it, takes effect only when their access token expires: 60 to 90 minutes by default. Ending a Data Steward's assignment in the catalogue takes effect at once.
- The frontend must keep tokens on its server side, refresh them, and never send them to the browser or log them.
- The `azp` check doesn't stop another CDP service that has obtained a token the frontend was issued from replaying it, because that token carries the frontend's `azp`. Only service-to-service authentication, proving the caller is the frontend, would. That's SQ12, decided after the IT Health Check tests it.
- Every request depends on Entra ID's signing keys. `jose` caches them, and the service fails closed when they can't be fetched, which is logged at `error` for alerting.

## Alternatives considered

- **Call as the frontend with the user's ID in the request.** Simpler for the API, but the API would have to trust the frontend completely: anyone who could call the API as the frontend could act as any user, with any role.
- **CDP service-to-service authentication only.** It proves which service is calling, but not which user, so it has the same weakness. It may be added as well as the user's token (SQ12).
- **One App Registration for both.** Simpler to request, but the roles and Microsoft Graph permissions would sit on the registration the frontend signs in with. Decided against on 25 November 2026 (BD13).

## Sources

- [GOV.UK API technical and data standards](https://www.gov.uk/guidance/gds-api-technical-and-data-standards) (OAuth 2.0, authorisation code with PKCE for users)
- Microsoft Entra ID [access tokens](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens) (claims, including `azp`, and their default lifetime)
- [OWASP API Security Top 10](https://owasp.org/www-project-api-security/) (API2, broken authentication)
- [LDATSPR-8](https://eaflood.atlassian.net/browse/LDATSPR-8), which built the sign-in and the token check
- Backend plan: decisions BD5, BD8, BD13, BD16 and BD18, questions SQ12 and SQ20 in the threat model, and the API design (section 5)
