# The spec

The pipeline plans, builds and reviews against a spec in two parts. `.agent/config.yml` says where each file is.

| File | Holds | Changes |
|---|---|---|
| Root architecture doc (`spec.architecture`) and each module's `architecture` file | Structure: module boundaries, dependencies, data flow, the shape of shared state and schemas, public interfaces, shared patterns | Rarely. These are usually core paths. |
| Each module's use case file (`use_cases`) | Behaviour: what each use case does, as a user or caller sees it, with its ID and status | With most issues |
| Code | Exact values: numbers, colours, sizes, wording, element IDs | Freely |

Docs never repeat a value that lives in code. They name where it lives instead, such as `LIMITS.maxUpload`. Diagrams are Mermaid.

## Use case files
One table row per use case, then its sub-cases as bullets:

```markdown
# core use cases

| ID | Use case | Status |
|---|---|---|
| UC-CORE-001 | Sign up with email | implemented |
| UC-CORE-002 | Reset a forgotten password | planned |

- **UC-CORE-001a Valid email:** an address without `@` is rejected with a message.
- **UC-CORE-001b Duplicate:** an address already registered is rejected.
- **UC-CORE-001c Welcome email** (planned): a new account gets a welcome email.
```

- **IDs** follow `spec.id_pattern`, where `{MODULE}` is the module's `code`. Use case IDs are defined only in use case files.
- **One rule each.** A use case with more than one rule is split into sub-cases: the ID plus a letter, one bullet each, one rule in one or two short sentences.
- **Status:**
  - `planned`: not built yet.
  - `implemented`: built, and a test names its ID in the test's name or a comment. Once a use case is split, tests name its sub-cases instead.
  - `untested`: existing behaviour written down without a test yet. Allowed, and listed by `check-ids` as debt. An issue that touches it adds the test and marks it `implemented`.
- A sub-case has its parent's status unless it says otherwise in brackets after the bold part.

`node .agent/scripts/check-ids.mjs` checks all of this in CI.
