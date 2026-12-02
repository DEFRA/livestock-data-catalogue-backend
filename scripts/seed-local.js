// Loads made-up catalogue data into a local MongoDB, for building and
// testing the UI: `npm run seed:local`. It refuses to run unless
// ENVIRONMENT is local and MONGO_URI names a local MongoDB, and it never
// runs in CDP: it isn't in the container image. See the README, "Seeding
// made-up data locally".
import { main } from './local-seed/main.js'

process.exitCode = await main()
