import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { keepRoads } from '../keepRoads';

const kept = (words: string) => {
  const { container } = render(<p>{keepRoads(words)}</p>);
  expect(container.textContent).toBe(words);
  return [...container.querySelectorAll('span')].map((span) => {
    expect(span).toHaveStyle({ whiteSpace: 'nowrap' });
    return span.textContent;
  });
};

describe('keepRoads', () => {
  it.each([
    ['Light trails on the I-90 bridge', ['I-90']],
    ['From SR-20 to US-97A, then I-5.', ['SR-20', 'US-97A', 'I-5']],
    ['US 2, SR 99 and Highway 101', ['US 2', 'SR 99', 'Highway 101']],
  ])('keeps the roads in "%s" whole, and every letter', (words, roads) => {
    expect(kept(words)).toEqual(roads);
  });

  it.each(['May 2020', 'April 7, 2020', 'a two-lane highway', 'Gate 2', 'In 2019 the skyline', 'mid-90s', 'July 2020-21'])('hands "%s" back as it is', (words) => {
    expect(keepRoads(words)).toBe(words);
  });
});
