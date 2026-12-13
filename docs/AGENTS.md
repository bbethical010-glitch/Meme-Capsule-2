# Coding Agent Guidelines

> **CRITICAL MANDATE**: Before modifying any code or configuration in this repository, **you MUST read and adhere to [`AGENT_RULES.md`](./AGENT_RULES.md)**.

## Workflow Overview
1. **First Step**: Review [`AGENT_RULES.md`](./AGENT_RULES.md) for protected areas and operating rules, and [`MEME_CAPSULE_KNOWLEDGE.md`](./MEME_CAPSULE_KNOWLEDGE.md) for canonical project architecture.
2. **Sync with Remote**: Run `git fetch origin` and verify `origin/main` commits to ensure no colleague has already implemented or auto-merged the feature.
3. **Current State**: Check [`STATE.md`](./STATE.md) for actual current implementation status and live endpoints.
4. **Project Context**: Check [`GEMINI.md`](./GEMINI.md) and [`MEME_CAPSULE_KNOWLEDGE.md`](./MEME_CAPSULE_KNOWLEDGE.md) for master architecture.
5. **Zero Schema Drift**: Never query new columns in edge code without physically verifying the live D1 schema first (`PRAGMA table_info(<table>)`).
6. **Multi-Judge Rules**: Human judges (1, 2, 3) strictly govern consensus and arbitration. The sole active AI Judge (`ai-judge` / `user-judge4`; Judge 5 retired in Migration 027) provides advisory pre-evaluations only and must NEVER push conflicts or arbitration to SuperAdmin.
7. **Audit Completeness**: All 4 configured judges (3 Human + 1 active AI Judge) must remain visible on the dashboard, with Exclude votes and Force Remove / Purge actions tracked and displayed.
8. **Execution**: Make focused changes without refactoring unrelated features.
9. **Testing**: Run `npx tsx scripts/check-state-writers.ts`, `npm test`, and `npm run build` (`tsc && tsc -p tsconfig.functions.json --noEmit && vite build`) to verify TypeScript, Functions types, and bundling.
10. **Documentation**: Update relevant Markdown docs in `docs/` and synchronize knowledge.
