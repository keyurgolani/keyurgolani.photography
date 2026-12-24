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
        // An ellipsis on either side
        ['and then…"what"', 'and then…“what”'],
        ['and then..."what" he said', 'and then...“what” he said'],
        ["and then…'what' he said", 'and then…‘what’ he said'],
        ['"Wait…" and gone', '“Wait…” and gone'],
        ['"Wait..." and gone', '“Wait...” and gone'],
        ['"Wait…"she said', '“Wait…”she said'],
        ['"…and then" it rained', '“…and then” it rained'],
        ['She said, "...and then"', 'She said, “...and then”'],
        ["gone…'til dawn", 'gone…’til dawn'],
        ["the night…'s end", 'the night…’s end'],
        // Figures in quotation marks, and years cut short
        ["Exit '12' sign", 'Exit ‘12’ sign'],
        ["Exit '12'", 'Exit ‘12’'],
        ["Exit '12' and the brothers' car", 'Exit ‘12’ and the brothers’ car'],
        ["Exits '7', '12' and '104'", 'Exits ‘7’, ‘12’ and ‘104’'],
        ['Exit "12" sign', 'Exit “12” sign'],
        ["'Class of '74'", '‘Class of ’74’'],
        ["Winter '05-'06", 'Winter ’05-’06'],
        ["Fish 'n chips, Rock 'N Roll", 'Fish ’n chips, Rock ’N Roll'],
        ["'Fish 'n chips' stand", '‘Fish ’n chips’ stand'],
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
        `8"x10"`,
        `an 8"x10" print`,
        `8"×10" and 24"X36"`,
        `8" x 10"`,
        `5'x7' and 8½" wide`,
        `24"w x 36"h`,
        `11"x14"x2"`,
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
        expect(curly(`"an 8"x10" print"`)).toBe(`“an 8"x10" print”`);
        expect(curly(`"8"x10""`)).toBe(`“8"x10"”`);
        expect(curly(`an 8"x10" of "Dusk"`)).toBe(`an 8"x10" of “Dusk”`);
        expect(curly(`"See https://example.com/a'b"`)).toBe(`“See https://example.com/a'b”`);
        expect(curly(`Say "it's https://example.com/it's."`)).toBe(`Say “it’s https://example.com/it's.”`);
    });
});
