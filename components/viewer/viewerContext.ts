'use client';

import { createContext } from 'react';
// Types only: the projection pulls the catalog schema and node:crypto in, which must stay out of the client bundle.
import type { ViewerImage } from '@/lib/catalog/projections/viewer';
import type { ViewerStep } from './viewerKeys';

export type ViewerMode = 'page' | 'modal';

/**
 * What one photograph tells the Viewer's shell when it mounts, so the shell's
 * controls, which outlive every move, show this photograph's position and
 * neighbors. Previous and next are hrefs, or null at an end.
 */
export interface ViewerChromeState {
    photoId: string;
    seriesTitle: string;
    closeHref: string;
    previousHref: string | null;
    nextHref: string | null;
    position: number;
    total: number;
    /** False when the revision holds no usable set, or its file failed, so Zoom has nothing to enlarge. */
    hasImage: boolean;
    /** True while its file has failed to load, until Retry. */
    failed: boolean;
    /** An untitled photograph whose image is named by its place, so the header doesn't say the position again. */
    namedByPlace: boolean;
    /** The photo's accent, else the series', already checked as `#rrggbb`. */
    accent: string | null;
    /** The series' canonical slug and the revision this photograph came from, which the neighbors' peeks are asked for in (9a). */
    seriesSlug: string;
    revisionId: string;
    /** The neighbors, by ID, or null at an end. */
    previousPhotoId: string | null;
    nextPhotoId: string | null;
    /** The series' first photograph and its last, by ID, which Home and End go to. */
    ends: [first: string, last: string];
    /** This photograph's own set, so it can peek back in once the Viewer has moved on from it. */
    image: ViewerImage | null;
    /** The authored title and the description, for the move's announcement (#178). */
    title: string | null;
    description: string | null;
}

/** A photograph as it peeks in beside the one under the finger (9a): its set (null for the missing-image box) and accent. */
export interface ViewerPeek {
    image: ViewerImage | null;
    accent: string | null;
}

/** How the shell keeps a peek: by the revision it came from and the photo, so a publish mid-session never peeks in a set from the revision before. */
export function peekKey(revisionId: string, photoId: string): string {
    return `${revisionId}/${photoId}`;
}

export interface ViewerShellContext {
    mode: ViewerMode;
    /** True once the shell renders the controls itself. Until then (the server HTML and hydration) the photograph renders them. */
    claimed: boolean;
    zoomed: boolean;
    /** The id of the header line, which names the modal dialog. */
    headingId: string;
    report(state: ViewerChromeState): void;
    /** Whether the technical details are open: the shell keeps it, so the panel stays open across moves within a visit (#7, decided). */
    technicalOpen: boolean;
    setTechnicalOpen(open: boolean): void;
    /**
     * The neighbors that peek in, by peekKey(), once a visitor has touched the photograph or moved. Empty under reduced
     * motion, where nothing follows the finger, and until then, so a first load shows one photograph (#6).
     */
    peeks: ReadonlyMap<string, ViewerPeek>;
    /**
     * After two quick moves the same way, the photograph left first, beyond its neighbor, until the slide lands. After
     * Home or End, the photograph left, `near`: in the neighbor's own place, though it isn't one.
     */
    farther: { side: ViewerStep; peek: ViewerPeek; near?: boolean } | null;
    /** True from a move's press to its photograph's arrival, so the stage says it's busy (#178). */
    busy: boolean;
    /** ViewerUnavailable says it's showing (true) and gone (false), so the shell drops the controls for a photograph that isn't there (#178). */
    reportUnavailable(showing: boolean): void;
    /** The modal's one close (one Back), which ViewerUnavailable's way back to the series uses. */
    close(): void;
}

/** Null outside a shell, where StoryViewer renders the whole Viewer on its own. */
export const ViewerContext = createContext<ViewerShellContext | null>(null);
