# Brief: <short title>

The brief is the plan PR's body. Its job is to give the reviewer a clear picture of the plan without opening `tasks.md` or the docs. Say what changes and how it behaves. Don't just list paths, IDs or yes/no answers. Assume the reviewer doesn't remember the code: when you name a type, module or file, say in a few words what it is.

The top part of the brief, from the title to "Screenshots", must fit in about one and a half screens. Keep the sections below it short too. The per-node lines under each Architecture diagram are expected and don't count as long-winded, as long as each is a single short line.

## Changes since last review
Only when revising after a person's review (`revise` mode). Say what moved since the last review and why, one line each. Otherwise leave this section out, also when fixing a failed audit: no one has reviewed that plan yet.

## Summary
Two or three sentences.

## Features
What changes for the user or caller, one or two lines each, describing the behaviour. No IDs.
- 

## Risk
`low`, `medium` or `high`, with one line of reasoning from `docs/harness/risk-rules.md`. If shared state, stored data or a schema changes, say whether the change is additive or breaking.

## Decisions to review
**Decisions to review** are choices someone could see or judge from outside the code: behaviour, wording users or callers see, values, placement, ordering, and names users or callers see. List each one the issue left open, with its reason, in one sentence. Write "None" if there are none.

**Design choices** are internal choices: storage shape, helper structure, seed or randomness handling, reuse of IDs, and the like. They go under "Architecture", not here.
- 

## Screenshots
The screens the pipeline will photograph for review: one line per scenario in the screenshot scenario file (`features.screenshots.scenarios` in `.agent/config.yml`) that is added or changed, saying what the screenshot shows. Write "Nothing visible" if there are none, or "Screenshots are off" if the config turns them off.
- `scenario-id`: what it shows

## Use cases
High level only: what the user or caller can now do, and the rules that matter to a reviewer. One short line per use case or sub-case (for example `UC-CORE-026a`, `UC-CORE-026b`, ...). No function names, arguments, rejection codes, check order or values. Those are in the docs and `tasks.md`. Write "None" if there are none.

**Added**
- `UC-...a` <title>: one line.

**Changed**
- `UC-...` <title>: before → after, in one line.

## Architecture
Two levels, so the reviewer can zoom in:
1. **Modules.** Always draw the same top-level diagram: every module in `.agent/config.yml` and its `depends_on`, with each module this plan touches coloured as changed. Under it, one line per changed module on what changes there.
2. **Inside each changed module.** One diagram per changed module, showing only the parts involved (files, types or classes) and how they connect, coloured as added, changed or removed. Under it, the per-node lines, then "Design choices:" with every design choice in that module, one line each with its reason. Write "None" after it if there are none.

Each node's text is only the name of a module, file, type or class, such as `CM["model/consorts.ts"]` or `GS["GameState"]`, with no description inside the node. Under each module's diagram, write one line per coloured node, in the order the nodes appear in the diagram: for an added part, what it does; for a changed part, what changed, at a high level; for a removed part, what replaced it or why it went. Uncoloured nodes get no line. These lines say what each part is or what changed; the design choices below them say why. For example:
- `model/consorts.ts`: the 位分 list and the consort types
- `GameState`: gains the list of consorts

Write "No change" under a level if nothing there changes.

## Data flow
Walk the reviewer through what happens when the user uses the new or changed feature, as a Mermaid `sequenceDiagram` with `User` and the modules involved as participants. Label each message with what the data means in plain words, such as "chosen file, size and name", not type or function names. Wrap new steps in `rect rgb(216,245,216)` and changed steps in `rect rgb(255,241,194)`. Draw one diagram per feature whose flow differs, and at most three. Under each, one line on anything surprising, such as data that isn't stored. Write "No change" if no data moves differently.

Diagrams use these styles. Write the legend line under each diagram. Mark a new or changed edge by adding `(new)` or `(changed)` to its label. Keep each edge label, and each message label in the Data flow `sequenceDiagram`, to a few words. Always put edge labels and node text in double quotes, or brackets, parentheses and `%` break the diagram. Start every Mermaid diagram with `%%{init: {"themeCSS": "foreignObject { overflow: visible; }"}}%%`, so no label is cut off when the reader's font is wider than the one Mermaid measured with. For example:
```
%%{init: {"themeCSS": "foreignObject { overflow: visible; }"}}%%
flowchart LR
P["profile/render.ts"]:::changed
U["UserId"]
U -->|"reads (changed)"| P
```
```
classDef added fill:#d8f5d8,stroke:#2e7d32
classDef changed fill:#fff1c2,stroke:#b7791f
classDef removed fill:#fde2e2,stroke:#c62828,stroke-dasharray:5 5
```
Legend: green = new, amber = changed, red dashed = removed.

## Schema and interface changes
One bullet per change. Start with the name, its module and what it is or holds, in plain words, then the change and why. For example: "`Account` (core; a signed-up user: email, plan and limits) adds `teams`, the teams the user belongs to, so ...". End with one line on migration: what happens to existing stored data. Write "None" if there are none.
- 

<details><summary>Full diff</summary>

Add a short comment on each changed or new type saying what it holds.

```diff
```
</details>

## Out of scope
Related things this plan does not do, one line each. Write "None" if there are none.

## Rejected alternatives
- One line each.

<details><summary>Core paths</summary>

## Core paths
List every core path this issue will change, one per line, in backticks. Write "None" if there are none.
- `path`

</details>
