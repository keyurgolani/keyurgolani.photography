/** How wide the copy is: enough for its colours and shapes, blurred by its size, as a photograph's stored LQIP is. */
const WIDTH = 24;

/** A tiny copy of a photograph already on screen, as a data URL to stand in while the same one is drawn again, or undefined where it can't be read. */
export function tinyCopyOf(image: HTMLImageElement | null | undefined): string | undefined {
  if (!image?.complete || image.naturalWidth === 0) return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = Math.max(1, Math.round((WIDTH * image.naturalHeight) / image.naturalWidth));
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  try {
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}
