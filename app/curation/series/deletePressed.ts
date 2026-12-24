/** The series this tab's last press named, so the page that follows takes the focus its button had. Reading it clears it. */
function pressed() {
    let named: string | null = null;
    const remember = (seriesId: string) => {
        named = seriesId;
    };
    const wasHere = (seriesId: string): boolean => {
        const here = named === seriesId;
        named = null;
        return here;
    };
    return [remember, wasHere] as const;
}

/** Delete, for the deleted series' page. */
export const [rememberDelete, wasDeletedHere] = pressed();

/** Put it back, for the series' own page. */
export const [rememberPutBack, wasPutBackHere] = pressed();
