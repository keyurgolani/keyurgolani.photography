// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../../test/helpers/runTsx';

// The words the site itself says to a visitor use the curly apostrophe, which the straight one sits badly beside in a
// book face. The owner's own writing (data/artist.ts, and what's published) is stored as it was typed and curled as it's
// shown (lib/site/curly.ts), the curator's screens are the owner's alone, and an error's message is for the log.

const ROOTS = ['app', 'components'];
const NOT_VISITOR = /(^|\/)(__tests__|curation|api)(\/|$)|SameOriginPostForm/;
const STRAIGHT = /[a-z](?:'|&apos;|&#39;)(?:t|s|re|ve|ll|d|m)\b/i;

function files(dir: string): string[] {
    return fs.readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
        const file = `${dir}/${entry.name}`;
        if (NOT_VISITOR.test(file)) return [];
        return entry.isDirectory() ? files(file) : /\.tsx?$/.test(entry.name) ? [file] : [];
    });
}

/** Every piece of text in the source, an error's message aside. */
function texts(file: string, source: string): string[] {
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isNewExpression(node) && /Error$/.test(node.expression.getText())) return;
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) found.push(node.text);
        ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
    return found;
}

const straight = (file: string, source: string) => texts(file, source).filter((text) => STRAIGHT.test(text));

describe("the site's own words", () => {
    it('use the curly apostrophe', () => {
        const all = ROOTS.flatMap(files);
        expect(all).toContain('components/viewer/viewerLabels.ts');
        expect(all.flatMap((file) => straight(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')).map((text) => `${file}: ${text}`))).toEqual([]);
    });

    it('are read from strings, templates and markup, and not from comments or errors', () => {
        expect(straight('a.tsx', "const a = \"didn't\"; const b = `${a} can't`; const c = <p>It&apos;s</p>;")).toHaveLength(3);
        expect(straight('a.tsx', "// didn't\nthrow new Error(\"It didn't load\"); const a = 'didn’t';")).toEqual([]);
    });
});
