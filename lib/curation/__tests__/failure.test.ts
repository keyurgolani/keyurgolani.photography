// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { couldntFinish } from '../failure';

describe('an unforeseen failure', () => {
    it('names its kind only when that says something, and never its message', () => {
        expect(couldntFinish('curator', 'series', new Error('EACCES: /home/someone/data'))).toBe("The curator couldn't finish that. Refresh and check the series before trying again.");
        expect(couldntFinish('inbox', 'item', new TypeError('x'))).toBe("The inbox couldn't finish that (TypeError). Refresh and check the item before trying again.");
        expect(couldntFinish('inbox', 'item', 'thrown words')).toBe("The inbox couldn't finish that. Refresh and check the item before trying again.");
    });
});
