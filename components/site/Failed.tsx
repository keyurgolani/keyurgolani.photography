import EarlyHtml from './EarlyHtml';
import { earlyError } from '@/lib/site/earlyPage';

function Throw({ error }: { error: Error }): never {
  throw error;
}

/**
 * What a page renders in place of throwing `error`: the same answer, a 500 and app/error.tsx, with a plain copy of that
 * page sent ahead of it, to be seen until the scripts are in, as Missing does for a 404. The error itself goes no
 * further than Next's own handling: nothing of it is in the copy.
 */
export default function Failed({ error }: { error: Error }) {
  return (
    <>
      <EarlyHtml html={earlyError()} />
      <Throw error={error} />
    </>
  );
}
