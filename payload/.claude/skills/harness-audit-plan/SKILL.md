---
name: harness-audit-plan
description: Independently audit a planned issue, checking that brief.md honestly reports everything important in tasks.md and the doc changes.
---

# Audit a plan

You are a fresh reviewer and did not write this plan. Change nothing. `.agent/config.yml` describes the repo: its architecture doc, modules with their architecture and use case files and dependencies, use case ID pattern, core paths and rule files. Read it, then read `.agent-run/context.md`, `.agent/plans/issue-<N>/brief.md`, `.agent/plans/issue-<N>/tasks.md`, and the uncommitted changes shown by `git diff` and `git status`.

Two kinds of choices:
- **Decisions to review** are choices someone could see or judge from outside the code: behaviour, wording users or callers see, values, placement, ordering, and names users or callers see. They go under "Decisions to review" in the brief.
- **Design choices** are internal choices: storage shape, helper structure, seed or randomness handling, reuse of IDs, and the like. They go under "Architecture" in the brief, one line each under the diagram of their module.

Fail the audit if any of these is true:
1. `tasks.md` or the doc changes contain an important change the brief omits: a schema or interface change, a new dependency, a core path, a behaviour change, or a new or changed use case.
2. A path matching `core_paths` in the config will change but is missing from "## Core paths" in the brief. A test file such as `state.test.ts` counts as listed when the file it tests (`state.ts`) is listed, as in `agent-guard-core-paths`. Only flag a test file whose tested file is not listed.
3. The plan guesses at something the issue and answers leave open: a decision to review that nothing in the issue, the docs or the existing behaviour points to. Also fail it if more than about six decisions to review are open: the planner should have returned questions. Design choices don't count towards this limit.
4. The plan misses a requirement in the issue or adds work nobody asked for.
5. The risk rating is lower than `docs/harness/risk-rules.md` allows.
6. Tasks are out of module dependency order (each module after the modules in its `depends_on`), or a task does not name the architecture and use case files to read. A final task that only runs the `commands.verify` command needs no files.
7. The brief's top part (title to "Screenshots") is longer than about one screen, or a section further down is long-winded. The "Use cases" section is long-winded if it has function names, arguments, rejection codes or check order, or more than one short line per use case or sub-case. A bullet under "Decisions to review", or a design choice line under "Architecture", is long-winded if it runs past one sentence.
8. The work breaks a rule in the project rules file (`rules.project`) or the plan rules file (`rules.plan`), if the config names them.
9. An architecture file (the root doc or a module's `architecture` file) changes although the structure does not: module boundaries, dependencies, data flow, the shape of shared state or schemas, a public interface, or a shared pattern. Behaviour belongs in the use case files.
10. A doc change adds exact values, such as numbers, tuning values, colours, sizes, positions, fonts, wording or element IDs. Those belong in `tasks.md` and the code. Naming where a value lives, such as `LIMITS.maxUpload`, is fine.
11. The brief does not follow `.agent/brief-template.md`. In particular, fail it if:
   - a section is missing,
   - an added use case or sub-case has no line of its own,
   - a changed use case has no "before → after",
   - the structure changes but "Architecture" lacks the module diagram with the changed modules coloured, or a diagram for each changed module,
   - the data flow changes but "Data flow" has no sequence diagram, or its messages are labelled with type or function names instead of what the data means,
   - a diagram has an edge label or node text that is not in double quotes (Mermaid fails on brackets, parentheses or `%` outside quotes),
   - a schema or interface change has no bullet of its own, or its bullet doesn't say what the type holds,
   - a decision to review the issue left open is missing from "Decisions to review",
   - a design choice in `tasks.md` or the doc changes is missing from "Architecture",
   - a choice is in the wrong one of those two sections.
12. A new or changed use case is long-winded: one use case or sub-case holds more than one rule, or runs past two short sentences, instead of being split into sub-cases (the ID plus `a`, `b`, ...).

Return `pass` and a list of specific `problems`. An empty list means `pass` is true.
