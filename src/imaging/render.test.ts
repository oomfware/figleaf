import GdkPixbuf from 'gi://GdkPixbuf';

import { describe, expect, it } from 'vitest';

import type { Box } from '../editing/box.ts';

import { createSurface, renderEdits } from './render.ts';

const SIZE = 64;

const createStripes = (hasAlpha: boolean): GdkPixbuf.Pixbuf => {
	const image = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, hasAlpha, 8, SIZE, SIZE);
	image.fill(0xffffffff);
	for (let x = 0; x < SIZE; x += 4) {
		image.new_subpixbuf(x, 0, 2, SIZE).fill(0x000000ff);
	}
	return image;
};

const getPixel = (image: GdkPixbuf.Pixbuf, x: number, y: number): number[] => {
	const offset = y * image.rowstride + x * image.nChannels;
	return Array.from(image.get_pixels().slice(offset, offset + image.nChannels));
};

const createBox = (style: Box['style'], x: number, width: number): Box => ({
	id: x,
	style,
	x,
	y: 0,
	width,
	height: SIZE,
});

describe('renderEdits', () => {
	it.each([false, true])('only changes pixels in boxes (alpha: %s)', (hasAlpha) => {
		const image = createStripes(hasAlpha);
		const result = renderEdits(image, { boxes: [createBox('blur', 16, 16)], strength: 12 });
		for (let x = 0; x < SIZE; x++) {
			if (x < 16 || x >= 32) {
				expect(getPixel(result, x, 30)).toEqual(getPixel(image, x, 30));
			} else {
				const [red] = getPixel(result, x, 30);
				expect(red).toBeGreaterThan(110);
				expect(red).toBeLessThan(145);
			}
		}
		expect(getPixel(image, 16, 30)[0]).toBe(0);
	});

	it.each([false, true])('pixelates into square blocks (alpha: %s)', (hasAlpha) => {
		const image = createStripes(hasAlpha);
		// brighter to the right, so that every block has its own color
		for (let x = 0; x < SIZE; x++) {
			image.new_subpixbuf(x, 0, 1, SIZE).fill(((x * 4) << 16) | 0xff);
		}
		const result = renderEdits(image, { boxes: [createBox('pixelate', 5, 59)], strength: 10 });
		expect(getPixel(result, 4, 30)).toEqual(getPixel(image, 4, 30));
		for (let x = 5; x < SIZE; x++) {
			const blockStart = Math.max(5, Math.floor(x / 10) * 10);
			expect(getPixel(result, x, 30)).toEqual(getPixel(result, blockStart, 30));
		}
		expect(getPixel(result, 9, 30)).not.toEqual(getPixel(result, 10, 30));
		expect(getPixel(result, 19, 30)).not.toEqual(getPixel(result, 20, 30));
		expect(getPixel(result, SIZE - 1, SIZE - 1).slice(3)).toEqual(hasAlpha ? [255] : []);
	});

	it('stays opaque at the edges of the image', () => {
		const result = renderEdits(createStripes(true), { boxes: [createBox('blur', 0, SIZE)], strength: 12 });
		for (const [x, y] of [
			[0, 0],
			[SIZE - 1, SIZE - 1],
		] as const) {
			expect(getPixel(result, x, y)[3]).toBe(255);
		}
	});

	it('keeps solid boxes on top of blurry ones', () => {
		const boxes = [createBox('solid', 10, 10), createBox('blur', 0, SIZE)];
		const result = renderEdits(createStripes(false), { boxes, strength: 12 });
		expect(getPixel(result, 15, 5)).toEqual([0, 0, 0]);
	});

	it('drops metadata', () => {
		const image = createStripes(false);
		image.set_option('tEXt::Comment', 'secret');
		expect(renderEdits(image, { boxes: [], strength: 12 }).get_option('tEXt::Comment')).toBeNull();
	});
});

describe('createSurface', () => {
	it('handles images smaller than the blur', () => {
		const image = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 1, 3);
		image.fill(0x336699ff);
		const { pixels: blurred } = createSurface(image, 'blur', 80, { x: 0, y: 0, width: 1, height: 3 });
		expect([blurred.width, blurred.height]).toEqual([1, 1]);
		expect(getPixel(blurred, 0, 0)).toEqual([0x33, 0x66, 0x99]);
	});

	it.each([
		['blur', false],
		['blur', true],
		['pixelate', false],
		['pixelate', true],
	] as const)('looks the same when only a part is needed (%s, alpha: %s)', (style, hasAlpha) => {
		const image = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, hasAlpha, 8, 211, 157);
		for (let y = 0; y < image.height; y += 3) {
			for (let x = 0; x < image.width; x += 3) {
				const color = ((x * 7919 + y * 104729) * 2654435761) >>> 0;
				image.new_subpixbuf(x, y, Math.min(3, image.width - x), Math.min(3, image.height - y)).fill(color);
			}
		}
		const whole = { x: 0, y: 0, width: image.width, height: image.height };
		for (const strength of [6, 7, 20]) {
			const expected = createSurface(image, style, strength, whole);
			for (const area of [
				{ x: 90, y: 60, width: 31, height: 17 },
				{ x: 0, y: 140, width: 5, height: 17 },
				{ x: 200, y: 0, width: 11, height: 1 },
			]) {
				const actual = createSurface(image, style, strength, area);
				const { scaleX, scaleY, pixels } = expected;
				// stretching also uses the pixels next to it
				const right = Math.min(Math.ceil((area.x + area.width) / scaleX) + 1, pixels.width);
				const bottom = Math.min(Math.ceil((area.y + area.height) / scaleY) + 1, pixels.height);
				for (let y = Math.max(Math.floor(area.y / scaleY) - 1, 0); y < bottom; y++) {
					for (let x = Math.max(Math.floor(area.x / scaleX) - 1, 0); x < right; x++) {
						expect(getPixel(actual.pixels, x, y)).toEqual(getPixel(pixels, x, y));
					}
				}
			}
		}
	});
});
