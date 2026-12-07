## Architecture

### game

```mermaid
%%{init: {"themeCSS": "foreignObject { overflow: visible; }"}}%%
flowchart LR
  CM["model/consorts.ts"]:::added
  GS["GameState"]:::changed
  ST["model/state.ts"]:::changed
  SC["screen.ts"]:::changed
  HS["harem/後宮.ts"]:::added
  ER["eraNames 年號"]:::changed
  OL["model/oldRanks.ts"]:::removed
  RN["render.ts"]
  CM -->|"位分 list (new)"| ST
  ST -->|"builds"| GS
  GS -->|"consorts (changed)"| SC
  SC -->|"opens (new)"| HS
  ER -->|"名妃 names"| SC
  SC --> RN
  classDef added fill:#d8f5d8,stroke:#2e7d32
  classDef changed fill:#fff1c2,stroke:#b7791f
  classDef removed fill:#fde2e2,stroke:#c62828,stroke-dasharray:5 5
```
Legend: green = new, amber = changed, red dashed = removed.

- `model/consorts.ts`: the 位分 list and the consort types
- `GameState`: gains the list of consorts
- `model/state.ts`: the starting state draws the 皇后
- `screen.ts`: opens and closes the harem screen
- `harem/後宮.ts`: the harem screen itself
- `eraNames 年號`: era name choice passes the 名妃 list
- `model/oldRanks.ts`: replaced by `model/consorts.ts`

Design choices:
- Consort ranks are a fixed array, because the order never changes.

## Data flow

```mermaid
%%{init: {"themeCSS": "foreignObject { overflow: visible; }"}}%%
sequenceDiagram
  participant User
  participant game
  rect rgb(216,245,216)
  User->>game: opens the 後宮
  game-->>User: consorts by 位分
  end
```
Legend: green = new, amber = changed, red dashed = removed.
