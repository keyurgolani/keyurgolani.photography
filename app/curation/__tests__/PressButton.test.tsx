import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PressButton from '../PressButton';

const button = () => screen.getByRole('button');

describe('a submit button while a press is out', () => {
    it('says what its own press is doing, at the width it had, and keeps its look', () => {
        const { rerender } = render(<PressButton off={false} working={null}>Save edits</PressButton>);
        vi.spyOn(button(), 'getBoundingClientRect').mockReturnValue({ width: 104 } as DOMRect);
        fireEvent.click(button());
        rerender(<PressButton off working="Saving…">Save edits</PressButton>);
        expect(button()).toHaveTextContent(/^Saving…$/);
        expect(button()).toHaveAttribute('aria-disabled', 'true');
        expect(button()).toBeEnabled();
        expect(button()).not.toHaveAttribute('data-off');
        expect(button()).toHaveStyle({ minWidth: '104px' });
        rerender(<PressButton off={false} working={null}>Save edits</PressButton>);
        expect(button()).toHaveTextContent(/^Save edits$/);
        expect(button().getAttribute('style') ?? '').toBe('');
        expect(button()).not.toHaveAttribute('aria-disabled');
    });

    it("only dims for another's", () => {
        render(<PressButton off working={null}>Decide later</PressButton>);
        expect(button()).toHaveTextContent('Decide later');
        expect(button()).toHaveAttribute('data-off', 'true');
    });
});
