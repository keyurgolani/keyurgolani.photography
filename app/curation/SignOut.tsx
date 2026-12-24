'use client';

import SameOriginPostForm from '@/components/site/SameOriginPostForm';
import { forgetDrafts } from './inbox/journey';

/**
 * Sign out, which also clears what this tab kept of anything typed and not saved. The page gives the button's class:
 * importing the curator's stylesheet here would put it on /curation, and Next would then load it on every visitor page.
 */
export default function SignOut({ buttonClassName }: { buttonClassName?: string }) {
    return <SameOriginPostForm action="/api/curation/logout" submitLabel="Sign out" buttonClassName={buttonClassName} onDone={forgetDrafts} />;
}
