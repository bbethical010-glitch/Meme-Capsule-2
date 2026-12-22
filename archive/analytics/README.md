# Archived application analytics

Kept outside the Pages Functions root, the production UI imports and the standalone Worker entry points. This snapshot includes previously uncommitted backend changes and the tested LIVE backlog fix. Do not use these files as a deployment target.

The feed consumer reads up to three pages per visible poll, follows the server cursor only while `has_more` is true, and displays **CATCHING UP** if the budget runs out. The next cycle resumes from the last completed page. Failure or cancellation discards partial work. The view keeps the 200 newest distinct IDs. The first load still requests the most recent 50 events. The archived code does not receive traffic in this release.

From the project root, `npm run test:analytics` tests the active retirement responses, the historical contracts and the feed logic. `node_modules/.bin/tsc -p archive/analytics/tsconfig.json` checks the archive separately. See the [cutover guide](../../docs/ANALYTICS_RETIREMENT.md).
