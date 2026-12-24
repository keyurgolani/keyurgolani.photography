import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeriesNext } from '@/lib/catalog/projections/series';
import type { SeriesPhotoProps } from '../SeriesPhoto';
import NextSeries from '../NextSeries';

const photos = vi.hoisted(() => ({ props: [] as unknown[] }));
vi.mock('../SeriesPhoto', () => ({
    default: (props: SeriesPhotoProps) => {
        photos.props.push(props);
        return <span data-testid="cover" />;
    },
}));

const cover = { image: { width: 3, height: 2, variants: {} }, focalPoint: { x: 0.5, y: 0.5 }, crop: 'cover' } as unknown as NonNullable<SeriesNext['cover']>;
const next: SeriesNext = { slug: 'fixture-b', title: 'Fixture series B', href: '/work/fixture-b', cover };
const nameOf = () => (photos.props.at(-1) as SeriesPhotoProps).travelName;

describe('NextSeries', () => {
    beforeEach(() => {
        photos.props = [];
    });

    it('is one link, named by its words alone, with the cover decorative inside it', () => {
        render(<NextSeries next={next} label="Next series" />);
        const link = screen.getByRole('link', { name: 'Next series Fixture series B' });
        expect(link).toHaveAttribute('href', '/work/fixture-b');
        expect(link).toContainElement(screen.getByTestId('cover'));
        expect((photos.props[0] as SeriesPhotoProps).alt).toBe('');
    });

    it("takes the cover's shared name only once it's pressed, so All bodies of work never moves it", () => {
        render(<NextSeries next={next} label="Next series" />);
        expect(nameOf()).toBeNull();
        const link = screen.getByRole('link');
        link.addEventListener('click', (event) => event.preventDefault());
        fireEvent.click(link);
        expect(nameOf()).toBe('cover-fixture-b');
    });

    it('is its words alone when the cover can\'t be shown', () => {
        render(<NextSeries next={{ ...next, cover: null }} label="Next series" />);
        expect(screen.queryByTestId('cover')).toBeNull();
        expect(screen.getByRole('link')).toHaveTextContent('Next series Fixture series B');
    });
});
