import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import ViewChange from '../[seriesId]/ViewChange';

const said = () => document.querySelector('[data-view-announcer]')?.textContent;

it('says the change to the descriptions and back, and nothing on arrival or for a new title (#266)', () => {
    const view = render(<ViewChange describing={false} name="Harbor" />);
    expect(said()).toBe('');
    view.rerender(<ViewChange describing={false} name="The harbor" />);
    expect(said()).toBe('');
    view.rerender(<ViewChange describing name="Descriptions" />);
    expect(said()).toBe('Descriptions');
    view.rerender(<ViewChange describing={false} name="The harbor" />);
    expect(said()).toBe('The harbor');
});
