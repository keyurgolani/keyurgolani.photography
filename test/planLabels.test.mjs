// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// #278: a private name for a batch of work, a review finding or a polish item
// means nothing to anyone without the plan it came from. Comments, docs and
// test titles name the issue or pull request (#14), or say the reason.

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The shapes those names took: the release plan's batches, parts of an issue, a review's findings, and polish items. */
const LABEL = new RegExp(
  [
    String.raw`(?<![\w#.-])(?:[AB](?:1[0-3]|[1-9])[A-Z]?|C[12]|F(?:1[0-4]|[1-9]))(?![\w-])`,
    String.raw`(?<![\w#.-])1[3-6]-\d[a-z]?(?![\w-])`,
    String.raw`(?<![\w-])(?:R\d-)?(?:P\d|C2|D1)-\d+(?:\.\d+)?[a-z]?(?![\w-])`,
    String.raw`(?<![\w/-])(?:m|gc|fc|fs|rc|left|curator|home|work|series|viewer\d?|photo|about|motion)-\d+(?![\w-]|\.\w)`,
    String.raw`(?<![\w-])cm-[a-z]+(?:-[a-z]+)*`,
    String.raw`\breview,? (?:[A-Z]\d+|\d+[a-z])(?![\w-])`,
    String.raw`\([SNMLDK]\d{1,2}(?:, [SNMLDK]\d{1,2})*\)`,
    String.raw`\bv2\.0\.0,? TBT\b|(?<![\w-])PARITY(?![\w-])`,
  ].join('|'),
  'g',
);

/** Real names that look like labels: where, which, and what each one is. */
const REAL_NAMES = [
  [/^(?:ci\/perf\/|test\/perfAb\.test\.mjs$|\.github\/workflows\/perf-ab\.yml$)/, /^[AB]\d$/, "the perf comparison's servers"],
  [/^lib\/catalog\/__tests__\/(?:purge\.test|purgeFixtures|retentionTombstones\.test)\.ts$/, /^B[12]$/, "photograph B's two asset revisions"],
  [/^(?:lib\/catalog\/plain-text\.ts|lib\/curation\/commands\.ts|scripts\/host\/legacy-move-aside\.sh|test\/legacyMoveAside\.test\.mjs)$/, /^C1$/, 'the C1 control characters'],
  [/^test\/prod\/pageFreshness\.test\.ts$/, /^F[1-9]$/, "the freshness rows, listed in the file's header"],
  [/^lib\/identity\/__tests__\/worker\.test\.ts$/, /^photo-\d$/, "the fixture's photographs"],
  [/^test\/hostDocs\.test\.mjs$/, /^(?:A8|B7E|F4)$/, "the docs' own label check, which gives examples"],
];

/** Not read: fixtures are data, and these hold no comments. */
const UNREAD = /^(?:public|test\/fixtures|docs\/screenshots)\/|(?:^|\/)package-lock\.json$/;
const SCRIPT = /\.(?:[cm]?js|jsx|tsx?)$/;
const HASH_COMMENTS = /\.(?:sh|ya?ml|jq|conf)$|(?:^|\/)(?:Dockerfile|\.[a-z]+ignore|\.env[.\w]*)$/;
const TEST_CALL = /^(?:it|test|describe|suite)$/;

/** Every comment and test title in a script, as [start, end] offsets. */
function scriptText(file, source) {
  const kind = /x$/.test(file) ? ts.ScriptKind.TSX : /ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const found = [];
  const isJSDoc = (node) => node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      let callee = node.expression;
      while (!ts.isIdentifier(callee) && (callee.expression ?? callee.tag)) callee = callee.expression ?? callee.tag;
      const [title] = node.arguments;
      if (ts.isIdentifier(callee) && TEST_CALL.test(callee.text) && (ts.isStringLiteralLike(title) || ts.isTemplateExpression(title))) found.push([title.getStart(parsed), title.end]);
    }
    const children = node.getChildren(parsed).filter((child) => !isJSDoc(child));
    // What comes before a token is white space and comments. JSX text has none of its own.
    if (children.length === 0 && node.kind !== ts.SyntaxKind.JsxText && node.getStart(parsed) > node.getFullStart()) found.push([node.getFullStart(), node.getStart(parsed)]);
    children.forEach(visit);
  };
  visit(parsed);
  return found;
}

/** The parts of a file people read rather than run: comments and test titles, and all of a doc. */
function prose(file, source) {
  if (SCRIPT.test(file)) return scriptText(file, source);
  if (file.endsWith('.md')) return [[0, source.length]];
  const comments = file.endsWith('.css') ? /\/\*[\s\S]*?\*\//g : HASH_COMMENTS.test(file) ? /(?:^|\s)#.*$/gm : null;
  return comments === null ? [] : [...source.matchAll(comments)].map((match) => [match.index, match.index + match[0].length]);
}

/** Each label in the file, with the real names left in. */
function labels(file, source) {
  // Parsing is the slow part, and most files hold nothing that looks like a label.
  if (source.search(LABEL) === -1) return [];
  return prose(file, source).flatMap(([start, end]) =>
    [...source.slice(start, end).matchAll(LABEL)].map((match) => ({ file, line: source.slice(0, start + match.index).split('\n').length, label: match[0] })),
  );
}

const realName = ({ file, label }) => REAL_NAMES.findIndex(([where, which]) => where.test(file) && which.test(label));

describe('private plan labels', () => {
  it('are found in a comment, a test title, a stylesheet, a workflow and a doc, and not in code', () => {
    const found = (file, source) => labels(file, source).map(({ line, label }) => `${line} ${label}`);
    expect(found('a.ts', "const a = 1;\n// The Inbox's poll (A8).\n/** B7E's badge, and v2.0.0 TBT. */\n")).toEqual(['2 A8', '3 B7E', '3 v2.0.0 TBT']);
    expect(found('a.test.tsx', "describe('deep entry (#5, B5)', () => {\n  it.each([1])(`keeps %s (m-331)`, () => {});\n});\n")).toEqual(['1 B5', '2 m-331']);
    expect(found('a.tsx', 'const a = <p>{/* gc-5 */}A4 paper</p>;\n')).toEqual(['1 gc-5']);
    expect(found('a.css', '/* The outline (R2-P2-3), the review S4, (M5) */\n.a { color: #a8b1c1; }\n')).toEqual(['1 R2-P2-3', '1 review S4', '1 (M5)']);
    expect(found('a.yml', 'name: A8\n# From 14-2, as viewer2-1 and cm-leave-out.\n')).toEqual(['2 14-2', '2 viewer2-1', '2 cm-leave-out']);
    expect(found('a.md', 'The home-7 row, from F12 and C1.\n')).toEqual(['1 home-7', '1 F12', '1 C1']);
    expect(found('a.ts', "const paper = 'A4'; const id = 'photo-4';\n")).toEqual([]);
    expect(found('a.ts', "// #14's review, #a8, UTF-8, SHA-256, h1, 2026-12-16, v1.7.0, grep -A8, photo-01.jpg, `Canon EOS R5`\n")).toEqual([]);
  });

  it('are in no comment, test title or doc: name the issue or pull request, or say the reason', () => {
    const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    // This file spells labels out, to check that they're found.
    const files = listed.split('\0').filter((file) => file !== '' && file !== 'test/planLabels.test.mjs' && !UNREAD.test(file) && (SCRIPT.test(file) || HASH_COMMENTS.test(file) || /\.(?:css|md)$/.test(file)) && fs.existsSync(path.join(REPO_ROOT, file)));
    expect(files.length).toBeGreaterThan(500);
    const found = files.flatMap((file) => labels(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')));
    expect(found.filter((label) => realName(label) === -1).map(({ file, line, label }) => `${file}:${line}: ${label}`)).toEqual([]);
    // An allowance nothing uses any more goes.
    const used = new Set(found.map(realName));
    expect(REAL_NAMES.filter((_name, index) => !used.has(index)).map(([, , why]) => why)).toEqual([]);
  }, 120_000);
});
