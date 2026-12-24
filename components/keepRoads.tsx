import type { ReactNode } from 'react';

/** I-90, SR-20, US 2, Highway 99: letters and a number a line can break between. */
const ROAD = /\b((?:[A-Z]{1,3}-|(?:I|US|SR|WA|BC|Hwy|Highway|Route|Rte)\.?[ -])\d{1,3}[A-Z]?)\b/;

/**
 * `words` with each road's name kept on one line. The words stay the owner's, letter for letter: a hyphen that doesn't
 * break would change what's copied, searched for and read out. Words with no road in them come back as they are.
 */
export function keepRoads(words: string): ReactNode {
  const parts = words.split(ROAD);
  if (parts.length === 1) return words;
  // Every other part is a road, by the pattern's one group.
  return parts.map((part, index) =>
    index % 2 === 0 ? (
      part
    ) : (
      <span key={index} style={{ whiteSpace: 'nowrap' }}>
        {part}
      </span>
    ),
  );
}
