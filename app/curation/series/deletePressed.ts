/** The series this tab's last press on Delete named, so the page that follows takes the focus its button had. */
let pressed: string | null = null;

export const rememberDelete = (seriesId: string) => {
    pressed = seriesId;
};

/** Whether it was this one, once: reading it clears it. */
export function wasDeletedHere(seriesId: string): boolean {
    const here = pressed === seriesId;
    pressed = null;
    return here;
}
