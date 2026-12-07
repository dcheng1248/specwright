import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Long node text gets clipped when GitHub renders a brief's Mermaid diagrams, worst with Chinese, Japanese or
// Korean names, which have no spaces to wrap at. So nodes hold only a name, and the description goes on its own
// line under the diagram. Mermaid sizes each label's box with the font it measured, and the box hides what doesn't
// fit, so a reader with a wider font loses the end of the label. The INIT line lets labels spill out of their box
// instead, and GitHub's renderer honours it. The planner, the auditor and the template must say so in the same words, or a plan can
// satisfy one and fail another.
const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const files = [
  'payload/.claude/skills/harness-plan-issue/SKILL.md',
  'payload/.claude/skills/harness-audit-plan/SKILL.md',
  'payload/.agent/brief-template.md',
];
const INIT = '%%{init: {"themeCSS": "foreignObject { overflow: visible; }"}}%%';
const shared = [
  "Each node's text is only the name of a module, file, type or class, such as `CM[\"model/consorts.ts\"]` or `GS[\"GameState\"]`, with no description inside the node.",
  "Under each module's diagram, write one line per coloured node, in the order the nodes appear in the diagram: for an added part, what it does; for a changed part, what changed, at a high level; for a removed part, what replaced it or why it went. Uncoloured nodes get no line.",
  'Keep each edge label, and each message label in the Data flow `sequenceDiagram`, to a few words.',
  'The top part of the brief, from the title to "Screenshots", must fit in about one and a half screens.',
  "The per-node lines under each Architecture diagram are expected and don't count as long-winded, as long as each is a single short line.",
  `Start every Mermaid diagram with \`${INIT}\`, so no label is cut off when the reader's font is wider than the one Mermaid measured with.`,
];

describe('diagram rules', () => {
  for (const file of files) {
    it(`${file} uses the shared wording`, () => {
      const text = read(file);
      for (const sentence of shared) expect(text).toContain(sentence);
      expect(text).not.toMatch(/about one screen\b/);
    });
  }
});

// A rough mechanical version of the auditor's diagram checks, run on the template's examples and a sample brief.
const NODE = /\b([A-Za-z]\w*)\["([^"]*)"\](?::::(\w+))?/g;
const EDGE = /\|"([^"]*)"\|/g;
const MESSAGE = /^\s*\w+\s*-[->x)]+\s*\w+\s*:\s*(.+)$/gm;
// Wide characters take about two Latin letters of room in a node.
const width = (text) => [...text].reduce((sum, char) => sum + (/[ᄀ-鿿가-힯豈-﫿＀-￯]/.test(char) ? 2 : 1), 0);
const words = (text) => text.replace(/\((new|changed)\)/, '').trim().split(/\s+/).length;

function diagramProblems(markdown) {
  const problems = [];
  const blocks = [...markdown.matchAll(/```(?:mermaid)?\n([\s\S]*?)```\n?([\s\S]*?)(?=```|$)/g)];
  for (const [, diagram, after] of blocks) {
    if (diagram.split('\n')[0].trim() !== INIT) problems.push('diagram does not start with the themeCSS line');
    const nodes = [...diagram.matchAll(NODE)].map(([, id, text, style]) => ({ id, text, style }));
    for (const { text } of nodes) {
      if (/[:;,]/.test(text) || width(text) > 32) problems.push(`node text is more than a name: ${text}`);
    }
    for (const [, label] of diagram.matchAll(EDGE)) if (words(label) > 4) problems.push(`edge label too long: ${label}`);
    if (/^\s*sequenceDiagram/m.test(diagram)) {
      for (const [, label] of diagram.matchAll(MESSAGE)) if (words(label) > 5) problems.push(`message label too long: ${label}`);
    }
    const coloured = nodes.filter((node) => node.style).map((node) => node.text);
    if (coloured.length === 0) continue;
    const lines = [...after.matchAll(/^- `([^`]+)`: (.+)$/gm)].map(([, name, rest]) => ({ name, rest }));
    if (lines.map((line) => line.name).join('\n') !== coloured.join('\n')) {
      problems.push(`per-node lines ${JSON.stringify(lines.map((l) => l.name))} do not match coloured nodes ${JSON.stringify(coloured)}`);
    }
    for (const line of lines) if (/\.\s+\S/.test(line.rest)) problems.push(`per-node line is more than one short line: ${line.name}`);
  }
  return problems;
}

describe('diagram checks', () => {
  it('pass on the sample brief with English and CJK names', () => {
    expect(diagramProblems(read('test/fixtures/brief-architecture.md'))).toEqual([]);
  });

  it('pass on the template\'s own examples', () => {
    const template = read('payload/.agent/brief-template.md');
    const nodes = [...template.matchAll(NODE)];
    expect(nodes.length).toBeGreaterThan(0);
    for (const [, , text] of nodes) expect(text).not.toMatch(/[:;,]/);
    expect(template).toContain(`\n\`\`\`\n${INIT}\nflowchart LR\n`);
  });

  it('catch the old long labels and a missing per-node line', () => {
    const old = [
      '```mermaid',
      'flowchart LR',
      '  SC["screen.ts: harem screen, openHarem, closeHarem; chooseEraName passes the 名妃 list"]:::changed',
      '  ST["model/state.ts"]:::changed',
      '  ST -->|"GameState gains consorts and createInitialState draws the 皇后"| SC',
      '```',
      '- `model/state.ts`: gains consorts',
      '',
    ].join('\n');
    const problems = diagramProblems(old);
    expect(problems.some((p) => p.startsWith('node text is more than a name'))).toBe(true);
    expect(problems.some((p) => p.startsWith('edge label too long'))).toBe(true);
    expect(problems.some((p) => p.startsWith('per-node lines'))).toBe(true);
    expect(problems).toContain('diagram does not start with the themeCSS line');
  });
});
