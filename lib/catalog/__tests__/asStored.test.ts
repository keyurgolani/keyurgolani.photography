import { expect, it } from 'vitest';
import { asStored, plainText } from '../plain-text';

it('is what plainText() stores, for anything it lets through (m-437)', () => {
    for (const value of ['', '  Harbor \n', 'One.\r\n\r\nTwo.\rThree.', 'Cafe\u0301', '\u00a0Night ferries\u3000']) expect(plainText(value, { limit: 100, lineBreaks: true })).toEqual({ ok: true, text: asStored(value) });
});
