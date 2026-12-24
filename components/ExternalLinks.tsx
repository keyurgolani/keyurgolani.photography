import { ArrowUpRight } from 'lucide-react';
import type { ExternalDestination } from '@/data/artist';
import ExternalLinkIcon from './ExternalLinkIcon';
import { WORD_ICON } from './iconSizes';
import styles from './ExternalLinks.module.css';

/** `me` says the page is the site owner's own, for a service that checks a profile against the site it names. */
const NEW_TAB = { target: '_blank', rel: 'me noopener' };
/** After the label, for a screen reader. */
const NEW_TAB_NOTE = '(opens in a new tab)';

/** Only `https:` and `mailto:` hrefs render, which keeps `javascript:` and relative URLs out. */
function hasSafeHref({ href }: ExternalDestination): boolean {
  try {
    const { protocol } = new URL(href);
    return protocol === 'https:' || protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * About's links to the artist's profiles, the site source, and any contact,
 * in authored order. Disabled entries and unsafe hrefs are left out, and with
 * none left there's no nav. Every page opens in a new tab, as its arrow says, and
 * the link's name says so too; a contact opens the mail app. `data-brand`
 * picks the brand's light in ExternalLinks.module.css.
 */
export default function ExternalLinks({ destinations }: { destinations: ExternalDestination[] }) {
  const shown = destinations.filter((destination) => destination.enabled && hasSafeHref(destination));
  if (shown.length === 0) return null;
  const name = shown.some((destination) => destination.kind === 'contact') ? 'External profiles and contact' : 'External profiles';
  return (
    <nav aria-label={name} className={styles.nav}>
      {/* Safari drops list semantics along with the list styling, so the role is explicit. */}
      <ul role="list" className={styles.list}>
        {shown.map(({ id, kind, label, href, icon }) => (
          <li key={id}>
            <a href={href} className={styles.link} data-brand={icon} {...(kind !== 'contact' && NEW_TAB)}>
              {icon ? (
                <span className={styles.mark}>
                  <ExternalLinkIcon icon={icon} className={styles.icon} />
                </span>
              ) : null}
              <span className={styles.label}>{label}</span>
              {kind !== 'contact' && (
                <>
                  {' '}
                  <span className="sr-only">{NEW_TAB_NOTE}</span>
                </>
              )}
              <ArrowUpRight {...WORD_ICON} className={styles.arrow} aria-hidden="true" focusable="false" />
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
