'use client';

import SameOriginPostForm from '@/components/site/SameOriginPostForm';
import { forgetDrafts } from './inbox/journey';
import styles from './curator.module.css';

/** Sign out, which also clears what this tab kept of anything typed and not saved. */
export default function SignOut() {
    return <SameOriginPostForm action="/api/curation/logout" submitLabel="Sign out" buttonClassName={styles.signOut} onDone={forgetDrafts} />;
}
