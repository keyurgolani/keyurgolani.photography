import StatusPage from '@/components/site/StatusPage';

/**
 * What every page of a draft says once the draft has moved on: every link in
 * an open preview stops at once, and none of its pages is missing. It has no
 * menu, whose links would only lead back here, and its one link takes the
 * whole window, so the bar above the frame names the new draft too. An ID
 * that never was a draft reads the same.
 */
export default function DraftChanged() {
    return (
        <StatusPage
            standalone
            heading="The draft has changed"
            actions={
                <a href="/curation/preview" target="_top">
                    Open the current preview
                </a>
            }
        >
            It changed since you opened this preview, so these pages are out of date.
        </StatusPage>
    );
}
