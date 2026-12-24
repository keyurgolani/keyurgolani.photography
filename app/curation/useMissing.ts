import { useState, type InvalidEvent } from 'react';

/**
 * A required field sent empty, said under the field as every refusal here is, in place of the browser's grey bubble.
 * The browser still stops the form. `missing` stays until something is typed, or a value is put back.
 */
export function useMissing() {
    const [missing, setMissing] = useState(false);
    const onInvalid = (event: InvalidEvent<HTMLInputElement>) => {
        event.preventDefault();
        setMissing(true);
        // The browser moves focus to the field only along with its bubble.
        event.currentTarget.focus();
    };
    return { missing, onInvalid, typed: () => setMissing(false) };
}
