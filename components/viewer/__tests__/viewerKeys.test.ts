import { describe, expect, it } from 'vitest';
import { endForKey, isViewerPath, panForKey, stepForKey, zoomForKey, type StepKey } from '../viewerKeys';

function key(name: string, modifiers: Partial<Pick<StepKey, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>> = {}, target: EventTarget | null = document.body): StepKey {
    return { key: name, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target, ...modifiers };
}

describe('stepForKey', () => {
    it('moves with Left and Right, and nothing else', () => {
        expect(stepForKey(key('ArrowLeft'), false)).toBe('previous');
        expect(stepForKey(key('ArrowRight'), false)).toBe('next');
        for (const other of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', ' ', 'Escape', 'Left', 'Right', 'PageDown']) {
            expect(stepForKey(key(other), false), other).toBeNull();
        }
    });

    it('leaves an arrow held with any modifier to its owner: Alt+Left is the browser\'s Back', () => {
        for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const) {
            expect(stepForKey(key('ArrowLeft', { [modifier]: true }), false), modifier).toBeNull();
            expect(stepForKey(key('ArrowRight', { [modifier]: true }), false), modifier).toBeNull();
        }
    });

    it('never moves while the photograph is zoomed, since its scroll region owns the arrows', () => {
        expect(stepForKey(key('ArrowLeft'), true)).toBeNull();
        expect(stepForKey(key('ArrowRight'), true)).toBeNull();
    });

    it('ignores a held key\'s auto-repeat, a key an input method is composing, and a key someone else already took (#178)', () => {
        for (const name of ['ArrowLeft', 'ArrowRight']) {
            expect(stepForKey({ ...key(name), repeat: true }, false), `${name} repeat`).toBeNull();
            expect(stepForKey({ ...key(name), isComposing: true }, false), `${name} composing`).toBeNull();
            expect(stepForKey({ ...key(name), defaultPrevented: true }, false), `${name} taken`).toBeNull();
            // The first press of the key, with nothing composing and nobody taking it, still moves.
            expect(stepForKey({ ...key(name), repeat: false, isComposing: false, defaultPrevented: false }, false), name).not.toBeNull();
        }
    });

    it('leaves the caret keys to form fields and editable text, inside them too', () => {
        document.body.innerHTML = `
            <input id="text" /><textarea id="area"></textarea><select id="pick"><option>a</option></select>
            <div contenteditable="true"><span id="inside">x</span></div>
            <div contenteditable="false"><span id="readonly">x</span></div>
            <button id="button" type="button">b</button>`;
        for (const id of ['text', 'area', 'pick', 'inside']) {
            expect(stepForKey(key('ArrowRight', {}, document.getElementById(id)), false), id).toBeNull();
        }
        // A button, the body, an element that isn't editable, or no element at all still move.
        for (const id of ['button', 'readonly']) {
            expect(stepForKey(key('ArrowRight', {}, document.getElementById(id)), false), id).toBe('next');
        }
        expect(stepForKey(key('ArrowLeft', {}, document), false)).toBe('previous');
        expect(stepForKey(key('ArrowLeft', {}, null), false)).toBe('previous');
        document.body.innerHTML = '';
    });
});

describe('endForKey and zoomForKey', () => {
    it('name Home and End, and the plus, minus and nought however the keyboard types them', () => {
        expect(['Home', 'End', 'PageUp'].map((name) => endForKey(key(name)))).toEqual(['first', 'last', null]);
        expect(['+', '=', '-', '0', '1', 'z'].map((name) => zoomForKey(key(name)))).toEqual([true, true, false, false, null, null]);
        expect(zoomForKey(key('+', { shiftKey: true }))).toBe(true);
        expect(endForKey(key('End', { shiftKey: true }))).toBeNull();
    });

    it("leave the browser's own zoom, a held, composing or taken key, and a field's, to their owner", () => {
        for (const name of ['Home', '+', '0']) {
            const ask = name === 'Home' ? endForKey : zoomForKey;
            for (const modifier of ['altKey', 'ctrlKey', 'metaKey'] as const) expect(ask(key(name, { [modifier]: true })), `${modifier} ${name}`).toBeNull();
            for (const taken of ['repeat', 'isComposing', 'defaultPrevented']) expect(ask({ ...key(name), [taken]: true }), `${taken} ${name}`).toBeNull();
            expect(ask(key(name, {}, document.createElement('textarea')))).toBeNull();
        }
    });
});

describe('panForKey', () => {
    it('names the way each arrow moves the zoomed photograph, held down too, and nothing else', () => {
        expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map((name) => panForKey({ ...key(name), repeat: true }))).toEqual([
            { x: -1, y: 0 },
            { x: 1, y: 0 },
            { x: 0, y: -1 },
            { x: 0, y: 1 },
        ]);
        for (const other of ['Home', 'Enter', ' ', 'Escape', 'PageDown', 'toString']) expect(panForKey(key(other)), other).toBeNull();
    });

    it('leaves a modified, composing or taken key, and an editable field\'s, to its owner', () => {
        for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const) expect(panForKey(key('ArrowLeft', { [modifier]: true })), modifier).toBeNull();
        expect(panForKey({ ...key('ArrowLeft'), isComposing: true })).toBeNull();
        expect(panForKey({ ...key('ArrowLeft'), defaultPrevented: true })).toBeNull();
        expect(panForKey(key('ArrowLeft', {}, document.createElement('input')))).toBeNull();
    });
});

describe('isViewerPath', () => {
    it('matches /work/<slug>/photo/<photoId> only', () => {
        expect(isViewerPath('/work/harbor/photo/ph_1')).toBe(true);
        expect(isViewerPath('/work/harbor/photo/ph_1/')).toBe(true);
        for (const path of ['/work/harbor', '/work/harbor/', '/work', '/work/harbor/photo', '/work/harbor/photo/', '/work/a/photo/b/c', '/gallery', '/x/work/a/photo/b', null]) {
            expect(isViewerPath(path), String(path)).toBe(false);
        }
    });
});
