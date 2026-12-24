import { expect, it } from 'vitest';
import { LONE_ICON, WORD_ICON } from '../iconSizes';

it.each([LONE_ICON, WORD_ICON])('an icon draws a 1.5 px line at $size', ({ size, strokeWidth }) => {
  expect((parseFloat(size) * 16 * strokeWidth) / 24).toBeCloseTo(1.5);
});
