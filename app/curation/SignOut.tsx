'use client';

import SameOriginPostForm from '@/components/site/SameOriginPostForm';
import { forgetDrafts, holdsDrafts } from './inbox/journey';

/** The browser's own question, as this shows on pages without the curator's stylesheet too. */
const ask = () => !holdsDrafts() || window.confirm("You typed or chose something you haven't saved. Signing out clears it from this tab. Sign out and lose it?");

/**
 * Sign out, which also clears what this tab kept of anything typed and not saved, once the curator says so. The page gives the button's class:
 * importing the curator's stylesheet here would put it on /curation, and Next would then load it on every visitor page.
 */
export default function SignOut({ buttonClassName }: { buttonClassName?: string }) {
    return <SameOriginPostForm action="/api/curation/logout" submitLabel="Sign out" buttonClassName={buttonClassName} confirm={ask} onDone={forgetDrafts} />;
}
