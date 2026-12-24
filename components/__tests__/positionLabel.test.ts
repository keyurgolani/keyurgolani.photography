import { describe, expect, it } from 'vitest';
import { positionLabel, positionRoom } from '../positionLabel';

// The one form Home's counter and the Viewer's header share (#4, #7): plain numbers, with the total's digits as the
// room the counter keeps.
describe('positionLabel', () => {
    it.each([
        [3, 9, '3 / 9'],
        [9, 9, '9 / 9'],
        [3, 10, '3 / 10'],
        [10, 10, '10 / 10'],
        [7, 100, '7 / 100'],
        [100, 100, '100 / 100'],
        [7, 120, '7 / 120'],
        [120, 120, '120 / 120'],
    ])('says %i of %i as %s', (position, total, label) => {
        expect(positionLabel(position, total)).toBe(label);
    });

    it('keeps the room the total needs, whatever the position', () => {
        expect([9, 10, 120].map((total) => positionRoom(total))).toEqual([{ '--digits': 1 }, { '--digits': 2 }, { '--digits': 3 }]);
    });
});
