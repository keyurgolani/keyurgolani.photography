'use client';

import { useState, type ComponentPropsWithRef } from 'react';
import { submitOff } from './inbox/useHydrated';

interface PressButtonProps extends ComponentPropsWithRef<'button'> {
    /** An action is out, this button's or another's, so it can't act: off, but focusable still. */
    off: boolean;
    /** What it says while its own press is out ("Saving…"), or null. */
    working: string | null;
}

/**
 * A submit button that says what it's doing while its own press is out, as Publish's do, so on a slow link it never
 * looks switched off. It keeps at least the width it had, so nothing beside it moves. Every other button only dims.
 */
export default function PressButton({ off, working, children, style, onClick, ...rest }: PressButtonProps) {
    const [width, setWidth] = useState<number>();
    return (
        <button
            type="submit"
            {...rest}
            {...submitOff(off)}
            data-off={off && working === null ? 'true' : undefined}
            style={working === null ? style : { ...style, minWidth: width, cursor: 'progress' }}
            // Enter in a field presses the form's button too, so this comes before every submit.
            onClick={(event) => {
                if (!off) setWidth(event.currentTarget.getBoundingClientRect().width);
                onClick?.(event);
            }}
        >
            {working ?? children}
        </button>
    );
}
