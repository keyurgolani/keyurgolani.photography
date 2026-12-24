import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * Every section of a series' page changes one record, and both of the Series screen's boxes another, each checked by
 * its version. So one change goes at a time: a press in another section waits for the answer and the page that follows
 * it, then goes with the version that page shows. Without that it would carry the old one, and be told that someone
 * changed the series, when it was the owner's own press.
 */
interface Now {
    /** The section whose change is out. */
    out: string | null;
    /** Sections with a press waiting, first come first. */
    waiting: readonly string[];
    /** What the page showed when the last finished change was sent, so a waiting press can tell its page is still to come. */
    from: string | null;
    /** Sections whose waiting press was let go, because the change before it got no answer. */
    unsent: readonly string[];
    /** Each section's answer that a later change made old: it isn't shown any more. */
    old: Readonly<Record<string, unknown>>;
}

const START: Now = { out: null, waiting: [], from: null, unsent: [], old: {} };

export function makeLine() {
    let now = START;
    const heard = new Set<() => void>();
    /** Each section's last answer. */
    const said = new Map<string, { status: string }>();
    return {
        said,
        read: () => now,
        set: (next: Partial<Now>) => {
            now = { ...now, ...next };
            for (const one of heard) one();
        },
        subscribe: (one: () => void) => {
            heard.add(one);
            return () => {
                heard.delete(one);
            };
        },
    };
}

export const Line = createContext<ReturnType<typeof makeLine> | null>(null);

/** What a section says when its waiting press was let go. */
export const UNSENT = "The change before this one got no answer, so this one wasn't sent. Press the button again once the page is up to date.";

/**
 * For a form on the page that changes another record, so it waits for nobody: whether a press elsewhere has made its
 * `answer` old, and `press`, which makes the others' old. Two sections then never show one message, one of them for a
 * button nobody pressed.
 */
export function useAnswerAmong(answer: { status: string }) {
    const shared = useContext(Line);
    const [own] = useState(makeLine);
    const line = shared ?? own;
    const now = useSyncExternalStore(line.subscribe, line.read, line.read);
    const me = useId();
    useEffect(() => {
        line.said.set(me, answer);
    }, [line, me, answer]);
    useEffect(() => () => void line.said.delete(me), [line, me]);
    return { old: now.old[me] === answer, press: () => line.set({ old: Object.fromEntries([...line.said].filter(([one]) => one !== me)) }) };
}

/** `value` as the last render had it, for a press that goes later than it was made. */
export function useLatest<T>(value: T) {
    const latest = useRef(value);
    useLayoutEffect(() => {
        latest.current = value;
    });
    return latest;
}

/**
 * A section's place in the line. `shown` is the version and live revision the page shows, and `state` and `pending`
 * are its action's. `take` sends a press now, or once the line is free; what it's given says whether it sent anything.
 */
export function useTurn(shown: string, state: { status: string }, pending: boolean) {
    const shared = useContext(Line);
    const [own] = useState(makeLine);
    const line = shared ?? own;
    const now = useSyncExternalStore(line.subscribe, line.read, line.read);
    const me = useId();
    const held = useRef<(() => boolean) | null>(null);
    const sent = useRef({ state, shown });
    const latest = useLatest({ state, shown });

    /** A press that waited was made before the last answer came, so a refusal in that answer stays to be read. */
    const start = (go: () => boolean, waited = false) => {
        sent.current = latest.current;
        const before = line.read().old;
        const old = Object.fromEntries([...line.said].filter(([one, answer]) => one !== me && (!waited || answer.status === 'done' || before[one] === answer)));
        line.set({ out: me, from: null, unsent: [], old });
        if (!go()) line.set({ out: null });
    };
    const take = (go: () => boolean) => {
        const { out, waiting } = line.read();
        if (out === null && waiting.length === 0) return start(go);
        held.current = go;
        if (!waiting.includes(me)) line.set({ waiting: [...waiting, me] });
    };

    // The answer is in, with the page it refreshed. No answer leaves the state as it was: nobody knows what was written, so nothing goes on top of it.
    const was = useRef(false);
    useEffect(() => {
        if (pending) {
            was.current = true;
            return;
        }
        if (!was.current) return;
        was.current = false;
        const { state: before, shown: from } = sent.current;
        if (state === before) line.set({ out: null, waiting: [], unsent: line.read().waiting });
        else line.set({ out: null, from: state.status === 'done' ? from : null });
    }, [pending, state, line]);

    useEffect(() => {
        // The line as it is, not as this render had it: a press can come between the two, and mustn't be dropped by the
        // effect of a page from before it.
        const { out, waiting, from } = line.read();
        if (!waiting.includes(me)) {
            held.current = null;
            return;
        }
        if (out !== null || waiting[0] !== me || from === latest.current.shown || held.current === null) return;
        const go = held.current;
        held.current = null;
        line.set({ waiting: waiting.slice(1) });
        start(go, true);
        // `start` reads what it needs when it runs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [now, shown, me, line]);

    useEffect(() => {
        line.said.set(me, state);
    }, [line, me, state]);

    // A section that goes takes its place in the line with it.
    useEffect(
        () => () => {
            const { out, waiting } = line.read();
            line.said.delete(me);
            line.set({ out: out === me ? null : out, waiting: waiting.filter((one) => one !== me) });
        },
        [line, me],
    );

    /** Whether the owner has gone on to another section since pressing here, so a finished change here leaves focus, and the page, where they are. */
    const away = (here: Element | null | undefined) => {
        if (now.waiting.some((one) => one !== me)) return true;
        const at = document.activeElement;
        return at !== null && at !== document.body && !!here && !here.contains(at);
    };

    return { away, busy: pending || now.out === me || now.waiting.includes(me), unsent: now.unsent.includes(me), old: now.old[me] === state, take };
}
