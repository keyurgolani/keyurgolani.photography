'use client';

import { useState, type ReactNode } from 'react';
import { Line, makeLine } from './useTurn';

/** Around the sections that change one record. A section outside one takes turns with itself alone. */
export function Turns({ children }: { children: ReactNode }) {
    const [line] = useState(makeLine);
    return <Line.Provider value={line}>{children}</Line.Provider>;
}
