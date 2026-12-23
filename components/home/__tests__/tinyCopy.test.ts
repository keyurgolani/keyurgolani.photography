import { afterEach, describe, expect, it, vi } from 'vitest';
import { tinyCopyOf } from '../tinyCopy';

const image = (naturalWidth: number, naturalHeight: number) => {
  const element = document.createElement('img');
  Object.defineProperties(element, { complete: { value: true }, naturalWidth: { value: naturalWidth }, naturalHeight: { value: naturalHeight } });
  return element;
};

describe('tinyCopyOf', () => {
  afterEach(() => vi.restoreAllMocks());

  it('draws the photograph whole, 24 px wide, in its own shape', () => {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AA==');
    const photograph = image(1920, 1280);
    expect(tinyCopyOf(photograph)).toBe('data:image/jpeg;base64,AA==');
    expect(drawImage).toHaveBeenCalledWith(photograph, 0, 0, 24, 16);
  });

  it('gives nothing for a photograph that never loaded, or where a canvas has no 2D context', () => {
    expect(tinyCopyOf(null)).toBeUndefined();
    expect(tinyCopyOf(image(0, 0))).toBeUndefined();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(tinyCopyOf(image(1920, 1280))).toBeUndefined();
  });
});
