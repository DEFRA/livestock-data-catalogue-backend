# Made-up catalogue data for local use

`npm run seed:local` loads these records into a local MongoDB, so the UI can be built and tested without real data. **Every value here is made up.** They're never loaded into a CDP environment (BD11), and they aren't in the service's container image, which holds only `src`.

## Where they come from

They're the prototype's made-up records (`livestock-data-catalogue-poc`, `app/data/catalogue`), which its journey 1 plan, section 7.9, planned as the backend's seed data. They're data, not code: no prototype code is copied (LDAT-213). They're copied here, so the seed doesn't need the prototype's repository, with these changes:

| What                        | In the prototype                                                                          | Here                                                                                                                                                   | Why                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Organisations               | Real organisation names, abbreviations and websites                                       | Made up: `Example Department`, `Example Animal Health Agency` and the rest, in the same hierarchy and with the same types, with `example.org` websites | No real catalogue data in the repository. The same made-up names as the search tests' fixtures (B9)    |
| Organisations named in text | Access rights and provenance descriptions name the real organisations                     | The made-up names instead                                                                                                                              | As above                                                                                               |
| People                      | A made-up name, email address and Entra Object ID for each                                | Only an obviously fake Entra Object ID, `00000000-0000-4000-8000-00000000000n`, and the organisation                                                   | The service never stores names or email addresses: it reads them from Microsoft Entra ID (Q34)         |
| Governance assignments      | Name their person by name and email address (`personName`, `personEmailAddressReference`) | Name their person by Entra Object ID (`personEntraObjectId`), as `creatorReference`, `lastReviewedByName` and `approvedByName` already do              | As above. Section 8 of the data model replaces both with the person's internal ID, which the seed does |

Everything else is as the prototype has it: the 14 data assets (12 Published or Deprecated, 1 Draft, DA11112, and 1 Retired, DA11116), their distributions, assignments, custodians and relationships, the delivery groups, data services, information assets and keywords, the codes and the dates. The reference lists aren't copied: the service seeds its own at start-up, and the seed checks every code here is in them.

## How they're converted

As the backend plan's data model says (`Plans/Backend/BACKEND-DATA-MODEL.md`, section 8, in the project's planning documents): a new internal ID for every record and embedded item, names replaced by the linked record's internal ID, people's Entra Object IDs replaced by their internal ID, dates as BSON dates, revision 1, and the search words a saved data asset has. The `systemCreatedByUserId` and `systemUpdatedByUserId` values are the prototype's made-up IDs. Keywords have no system attributes in the prototype, so they're created by `system` when the seed runs, as the service's starting reference values are.

## People

| Entra Object ID                        | Organisation                  | Governance roles                                                                                                        |
| -------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `00000000-0000-4000-8000-000000000001` | Example Animal Health Agency  | Data Owner of DA11111, a Data Steward of DA11118, and was a Data Steward of DA11117 until 31 March 2026                 |
| `00000000-0000-4000-8000-000000000002` | Example Animal Health Agency  | A Data Steward of DA11111 and of the draft DA11112, and Data Owner and a Data Steward of DA11117 and DA11118            |
| `00000000-0000-4000-8000-000000000003` | Example Payments Agency       | Data Owner and Data Steward of DA11113, DA11114, DA11119 and DA1111A, and a Data Steward of DA11111 from 4 January 2027 |
| `00000000-0000-4000-8000-000000000004` | Example Livestock Information | Data Owner and Data Steward of DA11115 and DA1111B                                                                      |
| `00000000-0000-4000-8000-000000000005` | Example Welsh Body            | Data Owner and Data Steward of DA1111D, and a Data Steward of DA11117                                                   |
| `00000000-0000-4000-8000-000000000006` | Example Scottish Body         | Data Owner and Data Steward of DA1111E                                                                                  |
| `00000000-0000-4000-8000-000000000007` | Example Department            | Data Owner and Data Steward of DA1111F                                                                                  |

No Microsoft Entra ID tenant knows these IDs, so the API shows "Name not available" for them.

## Changing the data

1. Edit the JSON. Use only made-up values: `example.org` web addresses, and obviously fake Entra Object IDs.
2. Run `npm test`. The tests check the records pass every rule the service applies: the API's field rules, every code in its list, every link to a record that exists, the S26 publication checks for every Published and Deprecated data asset, and the database's validators.
3. Run `npm run format` before committing.
