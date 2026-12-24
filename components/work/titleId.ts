/** Work's title, where Top (WorkFoot) lands. */
export const WORK_TITLE_ID = 'work-title';

/** A series' entry on Work, where its own page's All bodies of work links land. */
export const workEntryId = (slug: string) => `series-${slug}`;

/**
 * The way back up, at the end of Work and of a series, and what a screen reader calls it. Interface copy, not authored
 * content. One short word, since a series' four end links need one row on a 320 px phone (SeriesPage.module.css).
 */
export const TOP = 'Top';
export const TOP_NAME = 'Top of the page';
