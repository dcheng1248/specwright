const ID = /UC-[A-Z]+-\d{3}[a-z]?\b/g;

/** Use cases: one table row each, `| UC-CORE-004 | title | status |`. */
export function parseUseCases(markdown) {
  const cases = new Map();
  for (const match of markdown.matchAll(/^\|\s*(UC-[A-Z]+-\d{3})\s*\|.*\|\s*(planned|implemented)\s*\|\s*$/gm)) {
    cases.set(match[1], match[2]);
  }
  return cases;
}

/**
 * Sub-cases: one bullet each, `- **UC-CORE-004a Title:** rule`. A sub-case has its
 * parent's status unless it says otherwise right after the bold part, as in
 * `- **UC-CORE-004c Title** (planned): rule`.
 */
export function parseSubCases(markdown) {
  const pattern = /^[-*]\s+\*\*(UC-[A-Z]+-\d{3})([a-z])\b[^*\n]*\*\*(?:\s*\((planned|implemented)\))?/gm;
  return [...markdown.matchAll(pattern)].map((match) => [match[1] + match[2], { parent: match[1], status: match[3] ?? null }]);
}

/**
 * useCaseDocs: the USE_CASES.md files, which define every ID.
 * structuralDocs: the architecture files, which must not hold use case tables.
 */
export function checkIds(useCaseDocs, tests, structuralDocs = []) {
  const cases = new Map();
  const subs = new Map();
  const errors = [];
  for (const doc of useCaseDocs) {
    for (const [id, status] of parseUseCases(doc)) {
      if (cases.has(id)) errors.push(`${id} is defined more than once`);
      cases.set(id, status);
    }
    for (const [id, sub] of parseSubCases(doc)) {
      if (subs.has(id)) errors.push(`${id} is defined more than once`);
      subs.set(id, sub);
    }
  }
  for (const [id, sub] of subs) {
    if (!cases.has(sub.parent)) errors.push(`${id} has no use case ${sub.parent} in the table`);
  }
  for (const doc of structuralDocs) {
    for (const id of parseUseCases(doc).keys()) {
      errors.push(`${id} is listed in an architecture file. Use cases belong in the module's USE_CASES.md`);
    }
  }
  const referenced = new Set(tests.flatMap((test) => test.match(ID) ?? []));
  for (const id of referenced) {
    if (!cases.has(id) && !subs.has(id)) errors.push(`${id} is used in a test but is not in any USE_CASES.md`);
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
