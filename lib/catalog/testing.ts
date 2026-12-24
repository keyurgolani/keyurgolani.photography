import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { EXTRACTOR_VERSION, type TechnicalKey } from '../identity/metadata';
import { currentProfileId } from '../identity/profile';
import { writeRegistry } from '../identity/registry';
import { keyOf } from '../identity/scan';
import { emptyRegistry, type AssetManifest, type PhotoRecord, type Registry, type SourceHealth, type VariantFile } from '../identity/types';
import { setWidthsFor } from '../identity/profile';
import { VARIANT_FORMATS, VARIANT_PIXELS, VARIANT_WIDTHS, WIDE_VARIANT, type SetWidth, type VariantFormat, type VariantWidth } from '../identity/variants';
import { mediaUrl } from '../media/url';
import { DATA_ROOT_FILE, DATA_ROOT_SCHEMA_VERSION } from '../storage/config';
import { readVersionedDocument, versionFile, versionText } from '../storage/document';
import { isInside, PRIVATE_DIR_MODE, PRIVATE_FILE_MODE, realpathLoose } from '../storage/fsx';
import { parseAuthoredRecord, revisionIdOf, type AuthoredKind } from './schema';
import type {
    AuthoredAlt,
    AuthoredPhoto,
    AuthoredSeries,
    AuthoredSite,
    CandidateAlt,
    CandidateContent,
    CandidatePhotoRecord,
    Crop,
    FocalPoint,
    PublicationPolicy,
    RuleContext,
    SeriesRecord,
    Visibility,
} from './types';
import { authoredPaths, authoredRecordDir, catalogPaths, readWorkingLayer } from './working-layer';

/**
 * Test catalogs: a data root with a working layer, #10's registry, and
 * optionally derivative sets, built from a seed so the same options always
 * give the same bytes. Test-only; nothing in the app imports it. Playwright
 * and ci/publish-fixture.ts load it under plain Node, so it must not reach
 * the reader, which is server-only: tests build one with
 * createCatalogReader(catalog.content, ...). All copy
 * reads as an obvious fixture, since no real series titles, statements,
 * descriptions, or locations exist yet.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE_TIME = '2026-01-01T00:00:00.000Z';
/** A 10 px WebP, for content built without image files. */
const PLACEHOLDER_LQIP = 'data:image/webp;base64,UklGRlYAAABXRUJQVlA4IEoAAADQAQCdASoKAAoAAUAmJYgCdAEO9ACA/v9P9f96f1AAAAAAfQ==';
export const DEFAULT_TECHNICAL: Partial<Record<TechnicalKey, string>> = {
    Make: 'Fixture Make',
    Model: 'Fixture Model',
    FocalLength: '35',
    FNumber: '2.8',
    ExposureTime: '1/250',
    ISO: '200',
};
/** Solid colors withAssets cycles through, so neighbors differ. */
const COLORS = [
    { r: 64, g: 92, b: 120 },
    { r: 140, g: 84, b: 60 },
    { r: 70, g: 118, b: 76 },
    { r: 120, g: 104, b: 140 },
] as const;

export type VariantByteTable = Record<VariantWidth, Record<VariantFormat, number>>;

export interface TestPhotoSpec {
    id?: string;
    /** The oriented source size. Defaults alternate 2400x1600 and 1600x2400. */
    width?: number;
    height?: number;
    /** Defaults to a reviewed fixture description. Null leaves it for the description rules. */
    alt?: AuthoredAlt;
    title?: string;
    caption?: string;
    focalPoint?: FocalPoint;
    crop?: Crop;
    accent?: string;
    credit?: string;
    location?: string;
    /** An authored capture date. */
    capturedAt?: string;
    /** #10's EXIF capture date. Defaults to 2024-01-01 plus one day per photo; null for undated. */
    capturedDate?: string | null;
    technical?: Partial<Record<TechnicalKey, string>>;
    /** The library-relative source path in the registry. Defaults to fixture-NNNN.jpg. */
    sourcePath?: string;
    sourceHealth?: SourceHealth;
    orientation?: number | null;
}

export interface TestSeriesSpec {
    id?: string;
    slug?: string;
    slugAliases?: string[];
    title?: string;
    statement?: string;
    shortStatement?: string;
    /** How many photos to take, in order, after earlier series took theirs. */
    photos?: number;
    /** Exact members, instead of `photos`. */
    photoIds?: string[];
    chapters?: { id: string; title: string; startPhotoId: string }[];
    openingPhotoId?: string;
    /** Defaults to the first member. */
    cover?: { photoId: string; focalPoint?: FocalPoint; wide?: true } | null;
    accent?: string;
    visibility?: Visibility;
    publicationPolicy?: PublicationPolicy;
}

export interface TestCatalogOptions {
    /** A count or one spec per photo. Defaults to 6. */
    photos?: number | TestPhotoSpec[];
    /** A count or one spec per series. Defaults to 2. Series without `photos` or `photoIds` split what's left. */
    series?: number | TestSeriesSpec[];
    /** Defaults to the first published series. */
    featuredSeriesIds?: string[];
    /** Work order. Defaults to every series in spec order. */
    seriesOrder?: string[];
    seed?: number;
    /** An empty or absent folder outside this repository. Defaults to a new temp folder. */
    root?: string;
    /** Write decodable WebP and AVIF files at each variant's size, and mark the profile ready. */
    withAssets?: boolean;
    /** Write each variant as a sparse file of this size instead, and mark the profile ready. */
    variantBytes?: VariantByteTable;
    /**
     * With `variantBytes`: each AVIF file starts with a real AVIF at its variant's size, and an ISOBMFF free box fills
     * it to its declared bytes, still sparse, so a browser decodes it and the first load takes the success path. WebP
     * stays zeros, which no browser that takes AVIF asks for until an AVIF file fails.
     */
    decodableAvif?: boolean;
    /** Give each photo wider than w1920 the fifth width too, as a set built now has. Without it, sets are as before it. */
    wide?: boolean;
    /** Defaults to #10's current profile. */
    profileId?: string;
}

/** What buildTestCatalog() returns: the records and content, with nothing on disk. */
export interface TestCatalogContent {
    seed: number;
    profileId: string;
    site: AuthoredSite;
    series: AuthoredSeries[];
    photos: AuthoredPhoto[];
    /** What compile would produce: published series in Work order with their photos, sorted by ID. */
    content: CandidateContent;
    revisionId: string;
}

export interface TestCatalog extends TestCatalogContent {
    root: string;
    registry: Registry;
    /**
     * A rule context for a candidate: a copy of `content`, the working layer
     * as read from disk, a copy of the registry, no active revision, and the
     * root as the data root.
     */
    context(overrides?: Partial<RuleContext>): Promise<RuleContext>;
    /** Removes the root, unless the caller named it. */
    cleanup(): Promise<void>;
}

/** mulberry32: a small seeded PRNG, so IDs repeat for a seed. */
function prng(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function uuidFrom(random: () => number): string {
    const bytes = Array.from({ length: 16 }, () => Math.floor(random() * 256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const sha256Hex = (text: string) => createHash('sha256').update(text).digest('hex');
const pad = (index: number, width = 4) => String(index + 1).padStart(width, '0');
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function dateAfter(days: number): string {
    return new Date(Date.UTC(2024, 0, 1 + days)).toISOString().slice(0, 10);
}

const zeroDigests = new Map<number, string>();
const ZEROS = Buffer.alloc(64 * 1024);

/** The SHA-256 of `bytes` zero bytes, which is what a sparse file of that size reads as. */
function zeroDigest(bytes: number): string {
    const cached = zeroDigests.get(bytes);
    if (cached) return cached;
    const hash = createHash('sha256');
    for (let left = bytes; left > 0; left -= ZEROS.length) hash.update(left >= ZEROS.length ? ZEROS : ZEROS.subarray(0, left));
    const digest = hash.digest('hex');
    zeroDigests.set(bytes, digest);
    return digest;
}

const headedDigests = new Map<string, string>();

/**
 * A sparse file that decodes (TestCatalogOptions.decodableAvif): `image`, then a free box's header for the rest of
 * `bytes`, whose body is the zeros a sparse file reads as. ISOBMFF decoders skip a free box.
 */
function decodableHead(image: Buffer, bytes: number): Buffer {
    const rest = bytes - image.length;
    if (rest < 8) throw new Error(`A ${image.length}-byte AVIF and its free box don't fit in ${bytes} bytes.`);
    const free = Buffer.alloc(8);
    free.writeUInt32BE(rest, 0);
    free.write('free', 4, 'latin1');
    return Buffer.concat([image, free]);
}

/** The SHA-256 of `head` followed by zeros to `bytes`, which is what a sparse file written from `head` reads as. */
function headedDigest(key: string, head: Buffer, bytes: number): string {
    const cacheKey = `${key}:${bytes}`;
    const cached = headedDigests.get(cacheKey);
    if (cached) return cached;
    const hash = createHash('sha256').update(head);
    for (let left = bytes - head.length; left > 0; left -= ZEROS.length) hash.update(left >= ZEROS.length ? ZEROS : ZEROS.subarray(0, left));
    const digest = hash.digest('hex');
    headedDigests.set(cacheKey, digest);
    return digest;
}

/** A plausible size for a variant when no file backs it. */
function estimatedBytes(width: number, height: number, format: VariantFormat): number {
    return Math.max(1, Math.round(width * height * (format === 'avif' ? 0.08 : 0.11)));
}

function variantSize(variant: SetWidth, width: number, height: number): { width: number; height: number } {
    const scaled = Math.min(variant === WIDE_VARIANT ? 2560 : VARIANT_PIXELS[variant], width);
    return { width: scaled, height: Math.max(1, Math.round((scaled * height) / width)) };
}

const encoded = new Map<string, Buffer>();

async function solidImage(width: number, height: number, color: (typeof COLORS)[number], format: VariantFormat | 'lqip'): Promise<Buffer> {
    const key = `${format}:${width}x${height}:${color.r},${color.g},${color.b}`;
    const cached = encoded.get(key);
    if (cached) return cached;
    const image = sharp({ create: { width, height, channels: 3, background: color } });
    const buffer = await (format === 'avif' ? image.avif({ quality: 50, effort: 0 }) : image.webp({ quality: format === 'lqip' ? 20 : 80 })).toBuffer();
    encoded.set(key, buffer);
    return buffer;
}

async function writeFileIn(file: string, data: string | Buffer): Promise<void> {
    await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: PRIVATE_DIR_MODE });
    await fs.promises.writeFile(file, data, { mode: PRIVATE_FILE_MODE });
}

/** Run `tasks` a few at a time, so thousands of small writes don't open thousands of files at once. */
async function inBatches<T>(items: readonly T[], task: (item: T) => Promise<void>, size = 64): Promise<void> {
    for (let start = 0; start < items.length; start += size) await Promise.all(items.slice(start, start + size).map(task));
}

function assertOutsideRepository(root: string): void {
    const target = realpathLoose(root);
    for (const forbidden of new Set([REPO_ROOT, process.cwd()])) {
        if (isInside(target, realpathLoose(forbidden))) throw new Error(`A test catalog must live outside ${forbidden}, not at ${root}. Use a temp folder.`);
    }
}

type AuthoredOf<K extends AuthoredKind> = K extends 'site' ? AuthoredSite : K extends 'series' ? AuthoredSeries : AuthoredPhoto;

function validated<K extends AuthoredKind>(kind: K, record: Record<string, unknown>): AuthoredOf<K> {
    const parsed = parseAuthoredRecord(kind, record);
    if (!parsed.ok) throw new Error(`The fixture ${kind} record is invalid: ${parsed.error.issues.map((issue) => `${issue.path} ${issue.message}`).join('; ')}`);
    return parsed.value as AuthoredOf<K>;
}

function publicAlt(alt: AuthoredAlt, carriedOver = false): CandidateAlt {
    if (alt === null) return carriedOver ? { kind: 'position' } : { kind: 'pending' };
    return alt.kind === 'decorative' ? { kind: 'decorative' } : { kind: 'described', text: alt.text };
}

/** Copy an authored text field onto a public record only when it holds something, as compile does. */
function present(value: string | undefined): string | undefined {
    return value !== undefined && /\S/.test(value) ? value : undefined;
}

interface AssetDir {
    dir: string;
    manifest: AssetManifest;
    /** `head`, where set, is written at the start of a sparse file (TestCatalogOptions.decodableAvif). */
    files: { name: string; data: Buffer | null; bytes: number; head?: Buffer }[];
}

/** Everything createTestCatalog() writes, built in memory. Asset dirs are relative to the data root. */
interface Composed extends TestCatalogContent {
    registry: Registry;
    manifests: AssetDir[];
}

async function compose(options: TestCatalogOptions): Promise<Composed> {
    const seed = options.seed ?? 1;
    const random = prng(seed);
    const profileId = options.profileId ?? currentProfileId();
    const assets: 'files' | 'sparse' | 'none' = options.withAssets ? 'files' : options.variantBytes ? 'sparse' : 'none';

    const photoSpecs: TestPhotoSpec[] = Array.isArray(options.photos) ? options.photos : Array.from({ length: options.photos ?? 6 }, () => ({}));
    const seriesSpecs: TestSeriesSpec[] = Array.isArray(options.series) ? options.series : Array.from({ length: options.series ?? 2 }, () => ({}));

    // Photos: authored records, registry records, and the asset half of their public records.
    const registry = emptyRegistry();
    const photos: AuthoredPhoto[] = [];
    const assetHalves = new Map<string, Omit<CandidatePhotoRecord, 'alt'> & { capturedDate: string | null }>();
    const manifests: AssetDir[] = [];
    for (const [index, spec] of photoSpecs.entries()) {
        const id = spec.id ?? `ph_${uuidFrom(random)}`;
        const assetRevision = `sha256-${sha256Hex(`fixture-asset:${seed}:${index}`)}`;
        const width = spec.width ?? (index % 2 === 0 ? 2400 : 1600);
        const height = spec.height ?? (index % 2 === 0 ? 1600 : 2400);
        const capturedDate = spec.capturedDate === undefined ? dateAfter(index) : spec.capturedDate;
        const technical = spec.technical ?? DEFAULT_TECHNICAL;
        const sourcePath = spec.sourcePath ?? `fixture-${pad(index)}.jpg`;
        const health = spec.sourceHealth ?? 'present';
        const color = COLORS[index % COLORS.length];

        const variants = {} as CandidatePhotoRecord['variants'];
        const manifestVariants = {} as AssetManifest['variants'];
        const files: AssetDir['files'] = [];
        for (const variant of options.wide ? setWidthsFor(width, height) : VARIANT_WIDTHS) {
            const size = variantSize(variant, width, height);
            const published = {} as CandidatePhotoRecord['variants'][VariantWidth];
            const listed = {} as Record<VariantFormat, VariantFile>;
            const declared = variant === WIDE_VARIANT ? undefined : options.variantBytes?.[variant];
            variants[variant] = published;
            manifestVariants[variant] = listed;
            for (const format of VARIANT_FORMATS) {
                let data: Buffer | null = null;
                let head: Buffer | undefined;
                let bytes: number;
                let digest: string;
                if (assets === 'files') {
                    data = await solidImage(size.width, size.height, color, format);
                    bytes = data.length;
                    digest = createHash('sha256').update(data).digest('hex');
                } else if (assets === 'sparse' && options.decodableAvif && format === 'avif') {
                    bytes = declared?.[format] ?? estimatedBytes(size.width, size.height, format);
                    head = decodableHead(await solidImage(size.width, size.height, color, format), bytes);
                    digest = headedDigest(`${format}:${size.width}x${size.height}:${color.r},${color.g},${color.b}`, head, bytes);
                } else {
                    bytes = declared?.[format] ?? estimatedBytes(size.width, size.height, format);
                    digest = zeroDigest(bytes);
                }
                files.push({ name: `${variant}.${format}`, data, bytes, ...(head && { head }) });
                listed[format] = { ...size, bytes, sha256: digest };
                published[format] = { url: mediaUrl({ photoId: id, assetRevision, profileId }, variant, format), ...size, bytes };
            }
        }
        let lqip = PLACEHOLDER_LQIP;
        if (assets === 'files') {
            const scale = 20 / Math.max(width, height);
            const small = await solidImage(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), color, 'lqip');
            lqip = `data:image/webp;base64,${small.toString('base64')}`;
        }

        assetHalves.set(id, {
            id,
            assetRevision,
            profileId,
            width,
            height,
            aspectRatio: Math.round((width / height) * 10_000) / 10_000,
            variants,
            lqip,
            technical,
            capturedDate,
        });
        if (assets !== 'none') {
            manifests.push({
                dir: path.join('assets', id, assetRevision, profileId),
                manifest: { schemaVersion: 1, photoId: id, assetRevision, profileId, variants: manifestVariants, lqip, createdAt: FIXTURE_TIME },
                files,
            });
        }

        const record: PhotoRecord = {
            photoId: id,
            createdAt: FIXTURE_TIME,
            source: { path: sourcePath, key: keyOf(sourcePath), present: health === 'present', observedRevision: assetRevision, lastSeenAt: FIXTURE_TIME },
            sourceHealth: health,
            duplicateOf: null,
            revisions: {
                [assetRevision]: {
                    assetRevision,
                    pixelDigest: `sha256-${sha256Hex(`fixture-pixels:${seed}:${index}`)}`,
                    firstSeenAt: FIXTURE_TIME,
                    firstSeenPath: sourcePath,
                    sourceBytes: 1_000_000 + index,
                    sourceFormat: 'jpeg',
                    width,
                    height,
                    orientation: spec.orientation ?? null,
                    derived: {
                        extractorVersion: EXTRACTOR_VERSION,
                        technical: Object.fromEntries(Object.entries(technical).map(([key, value]) => [key, { value, source: 'fixture' }])),
                        capturedDate: capturedDate === null ? null : { value: capturedDate, source: 'fixture' },
                    },
                    curatorOnly: { extractorVersion: EXTRACTOR_VERSION },
                    profiles: { [profileId]: assets === 'none' ? { state: 'pending', attempts: 0 } : { state: 'ready', attempts: 1, readyAt: FIXTURE_TIME } },
                },
            },
        };
        registry.photos[id] = record;

        photos.push(validated('photo', {
            schemaVersion: 1,
            version: 1,
            baseRevisionId: null,
            kind: 'photo',
            id,
            assetRevision,
            alt: spec.alt === undefined ? { kind: 'described', text: `Fixture description of photograph ${pad(index)}.`, reviewed: true } : spec.alt,
            ...Object.fromEntries(
                (['title', 'caption', 'focalPoint', 'crop', 'accent', 'credit', 'location', 'capturedAt'] as const)
                    .filter((key) => spec[key] !== undefined)
                    .map((key) => [key, spec[key]]),
            ),
        }));
    }

    // Series: members in order, then those without a count split what's left.
    const queue = photos.map((photo) => photo.id);
    const fixed = seriesSpecs.reduce((sum, spec) => sum + (spec.photoIds ? 0 : spec.photos ?? 0), 0);
    const open = seriesSpecs.filter((spec) => !spec.photoIds && spec.photos === undefined).length;
    const left = Math.max(0, photos.length - fixed);
    let openIndex = 0;
    const series: AuthoredSeries[] = seriesSpecs.map((spec, index) => {
        const id = spec.id ?? `ser_fixture-${pad(index, 2)}`;
        let members: string[];
        if (spec.photoIds) {
            members = spec.photoIds;
        } else {
            const count = spec.photos ?? Math.floor(left / open) + (openIndex++ < left % open ? 1 : 0);
            members = queue.splice(0, count);
        }
        const number = pad(index, 2);
        return validated('series', {
            schemaVersion: 1,
            version: 1,
            baseRevisionId: null,
            kind: 'series',
            id,
            slug: spec.slug ?? id.slice('ser_'.length),
            slugAliases: spec.slugAliases ?? [],
            title: spec.title ?? `Fixture series ${number}`,
            statement: spec.statement ?? `Fixture statement for series ${number}. Not real copy.`,
            shortStatement: spec.shortStatement ?? `Fixture short statement for series ${number}.`,
            photoIds: members,
            chapters: spec.chapters ?? [],
            ...(spec.openingPhotoId ? { openingPhotoId: spec.openingPhotoId } : {}),
            cover: spec.cover === undefined ? (members[0] ? { photoId: members[0] } : null) : spec.cover,
            ...(spec.accent ? { accent: spec.accent } : {}),
            visibility: spec.visibility ?? 'published',
            publicationPolicy: spec.publicationPolicy ?? 'review-required',
        });
    });
    const firstPublished = series.find((entry) => entry.visibility === 'published');
    const site = validated('site', {
        schemaVersion: 1,
        version: 1,
        baseRevisionId: null,
        kind: 'site',
        featuredSeriesIds: options.featuredSeriesIds ?? (firstPublished ? [firstPublished.id] : []),
        seriesOrder: options.seriesOrder ?? series.map((entry) => entry.id),
    });

    // Content: what compile would make of this working layer.
    const authoredById = new Map(photos.map((photo) => [photo.id, photo]));
    const seriesById = new Map(series.map((entry) => [entry.id, entry]));
    const publicPhotos = new Map<string, CandidatePhotoRecord>();
    const contentSeries: SeriesRecord[] = [];
    for (const seriesId of site.seriesOrder) {
        const authored = seriesById.get(seriesId);
        if (!authored || authored.visibility !== 'published' || !authored.cover) continue;
        const members = authored.photoIds.filter((photoId) => authoredById.has(photoId) && assetHalves.has(photoId));
        if (members.length === 0) continue;
        for (const photoId of members) {
            if (publicPhotos.has(photoId)) continue;
            const { capturedDate, ...asset } = assetHalves.get(photoId) as NonNullable<ReturnType<typeof assetHalves.get>>;
            const authoredPhoto = authoredById.get(photoId) as AuthoredPhoto;
            const record: CandidatePhotoRecord = { ...asset, alt: publicAlt(authoredPhoto.alt, authoredPhoto.carryOver !== undefined) };
            for (const key of ['title', 'caption', 'credit', 'location'] as const) {
                const value = present(authoredPhoto[key]);
                if (value !== undefined) record[key] = value;
            }
            if (authoredPhoto.focalPoint) record.focalPoint = authoredPhoto.focalPoint;
            if (authoredPhoto.crop) record.crop = authoredPhoto.crop;
            if (authoredPhoto.accent) record.accent = authoredPhoto.accent;
            const capturedAt = authoredPhoto.capturedAt ?? capturedDate ?? undefined;
            if (capturedAt) record.capturedAt = capturedAt;
            publicPhotos.set(photoId, record);
        }
        const dates = members.map((photoId) => publicPhotos.get(photoId)?.capturedAt).filter((value): value is string => Boolean(value)).sort(compare);
        contentSeries.push({
            id: authored.id,
            slug: authored.slug,
            slugAliases: authored.slugAliases,
            title: authored.title,
            statement: authored.statement,
            shortStatement: authored.shortStatement,
            photoIds: members,
            chapters: authored.chapters,
            ...(authored.openingPhotoId ? { openingPhotoId: authored.openingPhotoId } : {}),
            cover: authored.cover,
            ...(authored.accent ? { accent: authored.accent } : {}),
            derived: { photoCount: members.length, ...(dates.length ? { capturedFrom: dates[0], capturedTo: dates[dates.length - 1] } : {}) },
        });
    }
    const content: CandidateContent = {
        site: { featuredSeriesIds: site.featuredSeriesIds },
        series: contentSeries,
        photos: [...publicPhotos.values()].sort((a, b) => compare(a.id, b.id)),
    };
    const revisionId = revisionIdOf(content);

    return {
        seed,
        profileId,
        site,
        series,
        photos,
        registry,
        manifests,
        content,
        revisionId,
    };
}

/**
 * The records and content createTestCatalog() would give for the
 * same options, with nothing written: no data root, registry file, or asset
 * files. For tests that read only the content, such as #6's payload budgets
 * over thousands of photos, where writing tens of thousands of files would
 * take minutes. `variantBytes` and `withAssets` still set every variant's
 * declared size, and `root` is ignored.
 */
export async function buildTestCatalog(options: TestCatalogOptions = {}): Promise<TestCatalogContent> {
    const { seed, profileId, site, series, photos, content, revisionId } = await compose(options);
    return { seed, profileId, site, series, photos, content, revisionId };
}

/**
 * The derivative files createTestCatalog() would write with `withAssets`, in
 * memory, by the `/media` URL each photo's public record names, with those
 * records. Nothing is written. For tests that read a fixture's own image
 * bytes, as the copy tone's sampler does.
 */
export async function buildTestAssetFiles(options: TestCatalogOptions = {}): Promise<{ photos: CandidateContent['photos']; files: Map<string, Buffer> }> {
    const { content, manifests } = await compose({ ...options, withAssets: true });
    const files = new Map<string, Buffer>();
    for (const { manifest, files: written } of manifests) {
        const photo = content.photos.find((record) => record.id === manifest.photoId);
        if (!photo) throw new Error(`No public record for ${manifest.photoId}.`);
        for (const file of written) {
            const [variant, format] = file.name.split('.') as [SetWidth, VariantFormat];
            if (file.data) files.set(photo.variants[variant]![format].url, file.data);
        }
    }
    return { photos: content.photos, files };
}

/**
 * Build a test catalog. Writes `data-root.json`, `authored/`, and
 * `identity/registry/`, plus `assets/<photoId>/<assetRevision>/<profileId>/`
 * with `withAssets` or `variantBytes`. Without either, the profile is
 * `pending` and no asset files exist, but `content` still describes the
 * variants as #10 would write them.
 */
export async function createTestCatalog(options: TestCatalogOptions = {}): Promise<TestCatalog> {
    let created: string | null = null;
    let root: string;
    if (options.root) {
        root = path.resolve(options.root);
        assertOutsideRepository(root);
        if (fs.existsSync(root) && fs.readdirSync(root).length > 0) throw new Error(`${root} is not empty.`);
    } else {
        created = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-fixture-'));
        root = path.join(created, 'data');
        assertOutsideRepository(root);
    }
    await fs.promises.mkdir(root, { recursive: true, mode: PRIVATE_DIR_MODE });
    await writeFileIn(path.join(root, DATA_ROOT_FILE), `${JSON.stringify({ schemaVersion: DATA_ROOT_SCHEMA_VERSION, initializedAt: FIXTURE_TIME }, null, 2)}\n`);

    const { registry, manifests, ...built } = await compose(options);
    const { site, series, photos } = built;

    // Write everything.
    const written = await writeRegistry(root, registry, 0);
    const paths = authoredPaths(root);
    // Each record as the version a writer would have committed.
    const writeRecord = (dir: string, record: { version: number }) => writeFileIn(versionFile(dir, record.version), versionText(record, record.version));
    await writeRecord(paths.site, site);
    await inBatches(series, (entry) => writeRecord(authoredRecordDir(root, 'series', entry.id), entry));
    await inBatches(photos, (photo) => writeRecord(authoredRecordDir(root, 'photo', photo.id), photo));
    await inBatches(manifests, async ({ dir: relative, manifest, files }) => {
        const dir = path.join(root, relative);
        await fs.promises.mkdir(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
        for (const file of files) {
            const target = path.join(dir, file.name);
            if (file.data) {
                await fs.promises.writeFile(target, file.data, { mode: PRIVATE_FILE_MODE });
            } else {
                // A sparse file: its declared size, read back as zeros, using no disk space, after its head if it has one.
                const handle = await fs.promises.open(target, 'w', PRIVATE_FILE_MODE);
                try {
                    if (file.head) await handle.write(file.head, 0, file.head.length, 0);
                    await handle.truncate(file.bytes);
                } finally {
                    await handle.close();
                }
            }
        }
        await fs.promises.writeFile(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: PRIVATE_FILE_MODE });
    });

    return {
        ...built,
        root,
        registry: written,
        context: async (overrides = {}) => ({
            candidate: structuredClone(built.content),
            authored: await readWorkingLayer(root),
            active: null,
            registry: structuredClone(written),
            roots: { dataRoot: root, libraryRoot: null },
            ...overrides,
        }),
        cleanup: async () => {
            if (created) await fs.promises.rm(created, { recursive: true, force: true });
        },
    };
}

/** One thing an ingestion path does, for assertOrderUntouched(). */
export interface OrderStep {
    name: string;
    run(): unknown;
}

const VERSION_NAME_RE = /^v[1-9]\d*\.json$/;
const TEMP_NAME_RE = /^\.v\d+\..+\.tmp$/;
const sha256 = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** A snapshot entry. `label` is `file`, `temp`, `older version`, or a version folder's state (`v<N>`, `no version`, `unreadable: ...`). */
interface SnapshotEntry {
    label: string;
    digest: string;
    /** The SHA-256 of the file, or of a version folder's newest version. */
    sha: string;
}

const isFolderEntry = (entry: SnapshotEntry) => !['file', 'temp', 'older version'].includes(entry.label);

/**
 * What `catalog/` and `authored/` hold, by data-root-relative path. A version
 * folder (lib/storage/document.ts) counts as one entry, the version a reader
 * gets from it and that file's SHA-256, so a commit shows as that document
 * moving from one version to the next. Each older version, each staged temp,
 * and any other file in the folder counts as a file of its own. Every other
 * file counts by its SHA-256.
 */
async function orderSnapshot(dataRoot: string): Promise<Map<string, SnapshotEntry>> {
    const entries = new Map<string, SnapshotEntry>();
    const relative = (file: string) => path.relative(dataRoot, file).split(path.sep).join('/');
    const visitEntry = async (file: string, label = 'file'): Promise<void> => {
        const stat = fs.statSync(file);
        if (stat.isDirectory()) await visit(file);
        else if (stat.isFile()) {
            // #16's one-time review backfill marker is review state, not order: the first tool write after the upgrade adds it.
            if (relative(file) === 'authored/review-backfill.json') return;
            const sha = sha256(file);
            entries.set(relative(file), { label, digest: sha, sha });
        }
    };
    const visit = async (dir: string): Promise<void> => {
        const names = fs.readdirSync(dir).sort();
        const versions = names.filter((name) => VERSION_NAME_RE.test(name)).map((name) => Number(name.slice(1, -'.json'.length)));
        if (versions.length === 0 && !names.some((name) => TEMP_NAME_RE.test(name))) {
            for (const name of names) await visitEntry(path.join(dir, name));
            return;
        }
        let label: string;
        let sha: string;
        try {
            const newest = await readVersionedDocument(dir);
            label = newest ? `v${newest.version}` : 'no version';
            sha = newest ? sha256(newest.file) : '';
        } catch (error) {
            label = `unreadable: ${(error as Error).name}`;
            sha = label;
        }
        entries.set(relative(dir), { label, digest: `${label} ${sha}`, sha });
        // A reader takes the highest number, which the folder's entry covers.
        const newestName = versions.length > 0 ? path.basename(versionFile(dir, Math.max(...versions))) : null;
        for (const name of names) {
            if (name === newestName) continue;
            const label = VERSION_NAME_RE.test(name) ? 'older version' : TEMP_NAME_RE.test(name) ? 'temp' : 'file';
            await visitEntry(path.join(dir, name), label);
        }
    };
    for (const dir of [catalogPaths(dataRoot).dir, authoredPaths(dataRoot).dir]) {
        if (fs.existsSync(dir)) await visit(dir);
    }
    return entries;
}

/**
 * Run `steps` in order and throw if any of them commits a version of a
 * document under `catalog/` or `authored/`, stages one, or changes, adds, or
 * removes a file or a document there, naming the step and what it touched. An
 * older version may only disappear, as a prune removes it. This is how the tests show that no ingestion path authors order: the reconcile
 * fact types, the sinks, and the watcher all go through it, and #14 and #17
 * add rows for their sinks.
 */
export async function assertOrderUntouched(dataRoot: string, steps: readonly OrderStep[]): Promise<void> {
    const before = await orderSnapshot(dataRoot);
    if (before.size === 0) throw new Error('catalog/ and authored/ hold no files, so there is nothing to compare.');
    const labelOf = (entry: SnapshotEntry) => (entry.label === 'file' || entry.label === 'temp' ? '' : ` (${entry.label})`);
    for (const step of steps) {
        await step.run();
        const after = await orderSnapshot(dataRoot);
        const changes = [
            ...[...before].flatMap(([name, was]) => {
                const now = after.get(name);
                if (!now || now.digest === was.digest) return [];
                return [isFolderEntry(was) || isFolderEntry(now) ? `changed ${name} (${was.label} to ${now.label})` : `changed ${name}${labelOf(was)}`];
            }),
            ...[...after].filter(([name]) => !before.has(name)).flatMap(([name, now]) => {
                // The version that was newest before a commit becomes an older one. The folder's entry already shows the commit.
                const folder = before.get(name.slice(0, name.lastIndexOf('/')));
                if (now.label === 'older version' && folder && `${folder.label}.json` === path.posix.basename(name) && folder.sha === now.sha) return [];
                return [`added ${name}${labelOf(now)}`];
            }),
            // A prune removes older versions, so only they may disappear.
            ...[...before].filter(([name, was]) => !after.has(name) && was.label !== 'older version').map(([name]) => `removed ${name}`),
        ];
        if (changes.length > 0) throw new Error(`The step "${step.name}" touched authored order: ${changes.join(', ')}.`);
    }
}
