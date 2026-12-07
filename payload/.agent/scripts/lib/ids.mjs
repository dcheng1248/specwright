import { idSource } from './config.mjs';

const DEFAULT_PATTERN = 'UC-{MODULE}-{NNN}';
const STATUS = '(planned|implemented|untested)';

const patterns = (idPattern = DEFAULT_PATTERN) => {
  const id = idSource(idPattern);
  return {
    // A use case or sub-case ID anywhere in text.
    any: new RegExp(`${id}[a-z]?(?![A-Za-z0-9])`, 'g'),
    // Use cases: one table row each, `| UC-CORE-004 | title | status |`.
    row: new RegExp(`^\\|\\s*(${id})\\s*\\|.*\\|\\s*${STATUS}\\s*\\|\\s*$`, 'gm'),
    // Sub-cases: one bullet each, `- **UC-CORE-004a Title:** rule`. A sub-case has its parent's
    // status unless it says otherwise right after the bold part: `- **UC-CORE-004c Title** (planned): rule`.
    sub: new RegExp(`^[-*]\\s+\\*\\*(${id})([a-z])(?![A-Za-z0-9])[^*\\n]*\\*\\*(?:\\s*\\(${STATUS}\\))?`, 'gm'),
  };
};

export function parseUseCases(markdown, idPattern) {
  const cases = new Map();
  for (const match of markdown.matchAll(patterns(idPattern).row)) cases.set(match[1], match[2]);
  return cases;
}

export function parseSubCases(markdown, idPattern) {
  return [...markdown.matchAll(patterns(idPattern).sub)].map((match) => [
    match[1] + match[2],
    { parent: match[1], status: match[3] ?? null },
  ]);
}

function collect(useCaseDocs, idPattern, errors) {
  const cases = new Map();
  const subs = new Map();
  for (const doc of useCaseDocs) {
    for (const [id, status] of parseUseCases(doc, idPattern)) {
      if (cases.has(id)) errors.push(`${id} is defined more than once`);
      cases.set(id, status);
    }
    for (const [id, sub] of parseSubCases(doc, idPattern)) {
      if (subs.has(id)) errors.push(`${id} is defined more than once`);
      subs.set(id, sub);
    }
  }
  return { cases, subs };
}

/**
 * useCaseDocs: the use case files, which define every ID.
 * structuralDocs: the architecture files, which must not hold use case tables.
 * `untested` use cases are allowed without tests; list them with untestedIds.
 */
export function checkIds(useCaseDocs, tests, structuralDocs = [], { idPattern } = {}) {
  const errors = [];
  const { cases, subs } = collect(useCaseDocs, idPattern, errors);
  for (const [id, sub] of subs) {
    if (!cases.has(sub.parent)) errors.push(`${id} has no use case ${sub.parent} in the table`);
  }
  for (const doc of structuralDocs) {
    for (const id of parseUseCases(doc, idPattern).keys()) {
      errors.push(`${id} is listed in an architecture file. Use cases belong in the module's use case file`);
    }
  }
  const referenced = new Set(tests.flatMap((test) => test.match(patterns(idPattern).any) ?? []));
  for (const id of referenced) {
    if (!cases.has(id) && !subs.has(id)) errors.push(`${id} is used in a test but is not in any use case file`);
  }
  const split = new Set([...subs.values()].map((sub) => sub.parent));
  for (const [id, status] of cases) {
    if (status === 'implemented' && !split.has(id) && !referenced.has(id)) {
      errors.push(`${id} is implemented but no test references it`);
    }
  }
  for (const [id, sub] of subs) {
    const status = sub.status ?? cases.get(sub.parent);
    if (status === 'implemented' && !referenced.has(id)) errors.push(`${id} is implemented but no test references it`);
  }
  return errors;
}

/** IDs whose status is `untested`: existing behaviour written down without a test yet. */
export function untestedIds(useCaseDocs, { idPattern } = {}) {
  const { cases, subs } = collect(useCaseDocs, idPattern, []);
  const split = new Set([...subs.values()].map((sub) => sub.parent));
  const parents = [...cases].filter(([id, status]) => status === 'untested' && !split.has(id)).map(([id]) => id);
  const children = [...subs].filter(([, sub]) => (sub.status ?? cases.get(sub.parent)) === 'untested').map(([id]) => id);
  return [...parents, ...children].sort();
}
