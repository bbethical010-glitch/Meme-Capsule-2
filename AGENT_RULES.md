# AGENT_RULES.md — Permanent Operating Instructions for AI Coding Agents

> **STOP. Before making any changes to this workspace, read `docs/AGENT_RULES.md` completely and follow every applicable instruction in it throughout your entire task.**
> 
> The authoritative canonical operating guide is maintained at:  
> 👉 [**docs/AGENT_RULES.md**](./docs/AGENT_RULES.md)
>
> **Authoritative Operating Guides:** This file and [`docs/AGENT_RULES.md`](./docs/AGENT_RULES.md) define the mandatory workspace operating rules, while [`docs/MEME_CAPSULE_KNOWLEDGE.md`](./docs/MEME_CAPSULE_KNOWLEDGE.md) serves as the master architectural specification. If a rule conflicts with a secondary document, these rules and the live codebase take precedence.

---

## Quick Summary of Inviolable Rules

1. **Read First**: Always read [`docs/AGENT_RULES.md`](./docs/AGENT_RULES.md) and [`docs/MEME_CAPSULE_KNOWLEDGE.md`](./docs/MEME_CAPSULE_KNOWLEDGE.md) before modifying any code.
2. **Zero Schema Drift**: **NEVER** write or deploy edge queries selecting new or modified database columns without FIRST physically verifying the live D1 schema via `PRAGMA table_info(<table>)` or applying migration files. Presumptive column querying was the cause of the October 2026 500 error outage and is strictly prohibited.
3. **Multi-Judge Role Division**:
   - **Human Judges (Judges 1, 2, 3)**: Exclusively govern consensus (unanimous keep, unanimous exclude, duplicate agreement, split/conflicts) and SuperAdmin arbitration.
   - **AI Judge (ai-judge / user-judge4)**: Provides assistive pre-evaluations to improve human efficiency. **AI Judge MUST NEVER push conflicts, arguments, or blockers onto the SuperAdmin console, nor trigger arbitration states.** Judge 5 has been completely removed.
   - **Full Dashboard Visibility**: All 4 configured judges (3 Human + 1 active AI Judge) must always be displayed in the SuperAdmin live progress strip and in comparison matrices.
   - **Mandatory Exclude & Force-Remove Audit**: Every judge's "Exclude" votes and "Force Remove" purges must be explicitly counted and visibly rendered on the SuperAdmin dashboard.
4. **Do Not Fix What Is Not Broken**: Never refactor working components, remove existing functionality, or change architectures without explicit user consent.
5. **No Blind Completion**: Every change must be tested with `npm run build` and relevant tests.
6. **Mandatory Documentation Synchronization**: Update all affected Markdown documents in `docs/` after every task.
7. **Cloudflare Free-Tier Resource Discipline**: Evaluate every feature, query, cron job, and polling change against Cloudflare Free Tier limits (Workers requests, D1 row reads/writes, KV writes/lists/deletes, R2 ops) before editing, optimize without removing security or core features, and keep [`docs/CLOUDFLARE_RESOURCE_AUDIT.md`](./docs/CLOUDFLARE_RESOURCE_AUDIT.md) and [`docs/OPTIMIZATION_PROPOSALS.md`](./docs/OPTIMIZATION_PROPOSALS.md) synchronized per the Resource Audit Policy in `docs/AGENT_RULES.md`.

For full guidelines, protected areas, testing requirements, and the pre-commit checklist, consult:
[**docs/AGENT_RULES.md**](./docs/AGENT_RULES.md)
