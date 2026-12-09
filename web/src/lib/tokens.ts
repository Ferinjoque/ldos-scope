// Turns a CSS colour token (any syntax the browser knows, oklch included)
// into a three.js colour by letting a canvas resolve it to sRGB.

import { Color, SRGBColorSpace } from 'three';

let ctx: CanvasRenderingContext2D | null = null;

export function tokenColor(name: string): Color {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  ctx ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', {
    willReadFrequently: true,
  });
  if (!ctx || !value) return new Color();
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return new Color().setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
}
