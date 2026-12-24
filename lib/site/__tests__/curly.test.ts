// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { curly } from '../curly';

describe('curly', () => {
    it.each([
        // Apostrophes
        ["I'm a software engineer", 'I’m a software engineer'],
        ["Tacoma's harbor and the islands' greens", 'Tacoma’s harbor and the islands’ greens'],
        ["their brothers' wrists.", 'their brothers’ wrists.'],
        ["Expo '74, the '90s, '90s neon", 'Expo ’74, the ’90s, ’90s neon'],
        ["April 2020's super pink moon", 'April 2020’s super pink moon'],
        ["rock 'n' roll, 'til dawn, 'Tis late", 'rock ’n’ roll, ’til dawn, ’Tis late'],
        ["'90s", '’90s'],
        ["O'Brien, Hawai'i", 'O’Brien, Hawai’i'],
        // Quotation marks
        ['"The Quad" in April', '“The Quad” in April'],
        ['He said, "Wait."', 'He said, “Wait.”'],
        ["'Dusk', not 'Dawn'", '‘Dusk’, not ‘Dawn’'],
        ["a 'round table' talk", 'a ‘round table’ talk'],
        ["all 'round the lake", 'all ’round the lake'],
        ['(“Dusk”) and ("Dawn")', '(“Dusk”) and (“Dawn”)'],
        ['the bridge—"the long one"—at night', 'the bridge—“the long one”—at night'],
        ['the bridge -"the long one"- at night', 'the bridge -“the long one”- at night'],
        ["the bridge–'the long one'", 'the bridge–‘the long one’'],
        ['"Wait—" and gone', '“Wait—” and gone'],
        ['["Dawn"]', '[“Dawn”]'],
        [`"'Dusk' again"`, '“‘Dusk’ again”'],
        [`"She called it 'Dusk'"`, '“She called it ‘Dusk’”'],
        [`"'90s neon"`, '“’90s neon”'],
        [`"Dusk"'s light`, '“Dusk”’s light'],
        ['"since 2020" and "after 2021"', '“since 2020” and “after 2021”'],
        ['"Dusk"', '“Dusk”'],
        ['two\n"lines"', 'two\n“lines”'],
    ])('%s', (typed, shown) => {
        expect(curly(typed)).toBe(shown);
        // Twice is once: words already turned stay.
        expect(curly(shown)).toBe(shown);
    });

    it.each([
        `5'10"`,
        `5' 10" tall`,
        `6' tall`,
        `a 12" print`,
        `47°36'22"`,
        `See https://example.com/it's?q='a'&b=1 for more`,
        'See www.example.com/it\'s.',
        "example.com/it's",
        '`it\'s "code"`',
        'No marks at all',
        '',
    ])('leaves %s as typed', (typed) => {
        expect(curly(typed)).toBe(typed);
    });

    it('tells the marks apart where they meet', () => {
        expect(curly(`"He's 5'10"" and it's a 12" print`)).toBe(`“He’s 5'10"” and it’s a 12" print`);
        expect(curly(`"a 12" print"`)).toBe(`“a 12" print”`);
        expect(curly(`"See https://example.com/a'b"`)).toBe(`“See https://example.com/a'b”`);
        expect(curly(`Say "it's https://example.com/it's."`)).toBe(`Say “it’s https://example.com/it's.”`);
    });
});
