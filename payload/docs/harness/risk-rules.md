# Risk rules

Use the highest level that applies. `.agent/plans/` does not count.

| Level | Applies when |
|---|---|
| High | A breaking change to shared state, stored data or a schema, the harness changes, existing user data could break, or a mistake would be hard to undo |
| Medium | Any core path changes, including an additive change to shared state or a schema, more than one module changes, dependencies or build config change, or behaviour changes across a module boundary |
| Low | Everything else: a small change inside one module, touching no core path |

Core-path changes are never low risk.

A **breaking** change removes, renames or retypes a field, or changes what an existing field or registry entry means, so existing code or data must change with it. An **additive** change only adds a field, a registry entry, a content row or a new function, and leaves everything already there working as before. Adding entries to a settings object or a catalogue is additive. Changing existing values is not a schema change at all.

A repo can add its own judgement rules, such as "any change to stored data without a migration is high", in its plan rules file (`rules.plan` in `.agent/config.yml`).

Use case files are not core paths unless the config lists them. Adding or changing a use case does not raise risk by itself. Behaviour changes are still checked at your plan review and in the screenshots.

A script applies the path-based rules after coding (`core_paths`, `medium_paths` and `high_paths` in `.agent/config.yml`). It can only raise the rating. It rates harness changes high and core paths medium, but never rates a model or schema file high by path, because a path cannot tell additive from breaking. The planner and agent reviewer apply the judgement rules, including whether a change is breaking. To correct a rating, change the `risk:` label yourself, and the metrics record that.

## Trial mode and skipping gates
Unless `gates.plan` or `gates.code` in `.agent/config.yml` says otherwise, every human gate stays on. Each closed PR records whether it would have skipped you:
- Plan gate: the planner rated it low.
- Final approval: it was rated low at plan and at the end, with no failed review rounds.

The starting bar is 20 consecutive low-risk PRs with no human edits, risk upgrades, reverts or escapes. The scorecard is `scorecard.md` on the `agent-metrics` branch. Skipping is your decision, not automatic: once the bar is met, set `gates.plan` to `low` to skip plan approval for low-risk plans (see "Skipping the plan gate" in `operations.md`). For final approval, set `gates.code` and label the issues you trust `skip-code-review` (see "Skipping code review" in `operations.md`). Each closed PR records actual skips as `skipped_plan_gate` and `skipped_code_gate`.
