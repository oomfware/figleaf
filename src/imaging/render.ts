import GdkPixbuf from 'gi://GdkPixbuf';

import { type Box, type BoxStyle, getBounds, type Rect, type Size } from '../editing/box.ts';
import type { Edits } from '../editing/editor.ts';

const { BILINEAR, NEAREST } = GdkPixbuf.InterpType;

const SOLID_COLOR = 0x000000ff;

// blur left to do after shrinking, in pixels of the shrunk image. lower is faster, but blockier
const SHRUNK_SIGMA = 1.5;

/** Style that needs a surface. */
export type SurfaceStyle = Exclude<BoxStyle, 'solid'>;

/** Obscured copy of an image, which boxes show a part of. */
export interface Surface {
	/** shrunk pixels, to be stretched from the top left corner of the image. black where not requested */
	pixels: GdkPixbuf.Pixbuf;
	/** width of a shrunk pixel in the image */
	scaleX: number;
	/** height of a shrunk pixel in the image */
	scaleY: number;
	/** whether to blend between shrunk pixels when stretching them */
	isSmooth: boolean;
}

// the shrunk pixels that cover an area of the image, along with some around them
const getShrunkArea = (image: Size, shrunk: Size, area: Rect, margin: number): Rect => {
	const scaleX = shrunk.width / image.width;
	const scaleY = shrunk.height / image.height;

	const x = Math.max(Math.floor(area.x * scaleX) - margin, 0);
	const y = Math.max(Math.floor(area.y * scaleY) - margin, 0);

	const right = Math.min(Math.ceil((area.x + area.width) * scaleX) + margin, shrunk.width);
	const bottom = Math.min(Math.ceil((area.y + area.height) * scaleY) + margin, shrunk.height);

	return { x, y, width: right - x, height: bottom - y };
};

const createKernel = (sigma: number): number[] => {
	const reach = Math.ceil(sigma * 3);

	const weights = Array.from({ length: reach * 2 + 1 }, (_, index) => {
		return Math.exp(-((index - reach) ** 2) / (2 * sigma ** 2));
	});

	const total = weights.reduce((sum, weight) => sum + weight, 0);

	return weights.map((weight) => weight / total);
};

// blurs along the rows and transposes, so that doing it twice covers both directions
const blurRows = (
	source: Float32Array,
	width: number,
	height: number,
	kernel: readonly number[],
): Float32Array => {
	const result = new Float32Array(source.length);
	const reach = (kernel.length - 1) / 2;

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let red = 0;
			let green = 0;
			let blue = 0;
			let alpha = 0;

			for (let index = 0; index < kernel.length; index++) {
				const from = (y * width + Math.min(Math.max(x + index - reach, 0), width - 1)) * 4;
				const weight = kernel[index];

				red += source[from] * weight;
				green += source[from + 1] * weight;
				blue += source[from + 2] * weight;
				alpha += source[from + 3] * weight;
			}

			const to = (x * height + y) * 4;

			result[to] = red;
			result[to + 1] = green;
			result[to + 2] = blue;
			result[to + 3] = alpha;
		}
	}

	return result;
};

const createBlurredSurface = (image: GdkPixbuf.Pixbuf, radius: number, area: Rect): Surface => {
	const factor = Math.max(1, radius / SHRUNK_SIGMA);
	const width = Math.max(1, Math.round(image.width / factor));
	const height = Math.max(1, Math.round(image.height / factor));
	const horizontalKernel = createKernel((radius * width) / image.width);
	const verticalKernel = createKernel((radius * height) / image.height);
	// the blur mixes in pixels this far away, and stretching it one more
	const margin = Math.ceil(Math.max(horizontalKernel.length, verticalKernel.length) / 2);
	const part = getShrunkArea(image, { width, height }, area, margin);

	const shrunk = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, image.hasAlpha, 8, width, height);
	if (shrunk === null) {
		throw new Error('not enough memory to blur the image');
	}

	const [scaleX, scaleY] = [width / image.width, height / image.height];
	image.scale(shrunk, part.x, part.y, part.width, part.height, 0, 0, scaleX, scaleY, BILINEAR);

	const { nChannels: channels, rowstride } = shrunk;
	const pixels = shrunk.get_pixels();
	const premultiplied = new Float32Array(part.width * part.height * 4);
	for (let y = 0; y < part.height; y++) {
		for (let x = 0; x < part.width; x++) {
			const from = (part.y + y) * rowstride + (part.x + x) * channels;
			const to = (y * part.width + x) * 4;
			const alpha = channels === 4 ? pixels[from + 3] / 255 : 1;
			premultiplied[to] = pixels[from] * alpha;
			premultiplied[to + 1] = pixels[from + 1] * alpha;
			premultiplied[to + 2] = pixels[from + 2] * alpha;
			premultiplied[to + 3] = alpha;
		}
	}

	const blurred = blurRows(
		blurRows(premultiplied, part.width, part.height, horizontalKernel),
		part.height,
		part.width,
		verticalKernel,
	);

	// scaling onto an image without alpha only works from another one without it
	const result = new Uint8Array(width * height * channels);
	for (let y = 0; y < part.height; y++) {
		for (let x = 0; x < part.width; x++) {
			const from = (y * part.width + x) * 4;
			const to = ((part.y + y) * width + part.x + x) * channels;
			const alpha = blurred[from + 3];
			if (alpha > 0) {
				result[to] = Math.round(blurred[from] / alpha);
				result[to + 1] = Math.round(blurred[from + 1] / alpha);
				result[to + 2] = Math.round(blurred[from + 2] / alpha);
				if (channels === 4) {
					result[to + 3] = Math.round(alpha * 255);
				}
			}
		}
	}

	const stretchable = GdkPixbuf.Pixbuf.new_from_bytes(
		result,
		GdkPixbuf.Colorspace.RGB,
		image.hasAlpha,
		8,
		width,
		height,
		width * channels,
	);

	return {
		pixels: stretchable,
		scaleX: image.width / width,
		scaleY: image.height / height,
		isSmooth: true,
	};
};

const createPixelatedSurface = (image: GdkPixbuf.Pixbuf, blockSize: number, area: Rect): Surface => {
	// the last blocks can reach past the edges of the image, so that all of them are square
	const width = Math.ceil(image.width / blockSize);
	const height = Math.ceil(image.height / blockSize);
	const pixels = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, image.hasAlpha, 8, width, height);
	if (pixels === null) {
		throw new Error('not enough memory to pixelate the image');
	}

	pixels.fill(SOLID_COLOR);

	const covered = { width: width * blockSize, height: height * blockSize };

	// edges of boxes can be between the pixels of the screen, which then show a bit of the next block
	const part = getShrunkArea(covered, { width, height }, area, 1);

	const scale = 1 / blockSize;
	image.scale(pixels, part.x, part.y, part.width, part.height, 0, 0, scale, scale, BILINEAR);

	return { pixels, scaleX: blockSize, scaleY: blockSize, isSmooth: false };
};

/**
 * Create the obscured copy of an image that boxes of a style show.
 *
 * @param image original image
 * @param style style of the boxes
 * @param strength standard deviation of the blur, or size of the blocks, in whole image pixels
 * @param area part of the image that is needed, which looks the same no matter how large it is
 * @returns obscured copy
 * @throws {Error} if there isn't enough memory
 */
export const createSurface = (
	image: GdkPixbuf.Pixbuf,
	style: SurfaceStyle,
	strength: number,
	area: Rect,
): Surface => {
	switch (style) {
		case 'blur': {
			return createBlurredSurface(image, strength, area);
		}
		case 'pixelate': {
			return createPixelatedSurface(image, strength, area);
		}
	}
};

/**
 * Get the part of an image that is needed to show the boxes of a style.
 *
 * @param boxes boxes, with at least one of the style
 * @param style style to look for
 * @returns area around all boxes of the style
 */
export const getStyleArea = (boxes: readonly Box[], style: SurfaceStyle): Rect => {
	return getBounds(boxes.filter((box) => box.style === style));
};

/**
 * Put an image on a solid color, if it has transparency.
 *
 * @param image image to flatten
 * @param color color as 0xRRGGBB
 * @returns opaque image, the same one if it already is
 * @throws {Error} if there isn't enough memory
 */
export const flatten = (image: GdkPixbuf.Pixbuf, color: number): GdkPixbuf.Pixbuf => {
	if (!image.hasAlpha) {
		return image;
	}

	const flat = image.composite_color_simple(image.width, image.height, NEAREST, 255, 8, color, color);
	if (flat === null) {
		throw new Error('not enough memory to flatten the image');
	}

	return flat;
};

/**
 * Get the order to draw boxes in. Solid ones go last, or others on top would reveal what they hide.
 *
 * @param boxes boxes in the order they were added
 * @returns boxes from bottom to top
 */
export const inPaintOrder = (boxes: readonly Box[]): Box[] => {
	return boxes.toSorted((a, b) => Number(a.style === 'solid') - Number(b.style === 'solid'));
};

/**
 * Apply edits to an image. Pixels in the boxes are replaced, not drawn over, so nothing of the original is
 * left in them.
 *
 * @param image original image, which stays as it is
 * @param edits edits to apply
 * @returns new image without any of the original's metadata
 * @throws {Error} if there isn't enough memory
 */
export const renderEdits = (image: GdkPixbuf.Pixbuf, edits: Edits): GdkPixbuf.Pixbuf => {
	// metadata is kept in options, which aren't copied
	const result = image.copy();
	if (result === null) {
		throw new Error('not enough memory to render the image');
	}

	const surfaces = new Map<SurfaceStyle, Surface>();
	for (const { style, x, y, width, height } of inPaintOrder(edits.boxes)) {
		// also under other styles: scaling can't report failure, which must not leave the original visible
		result.new_subpixbuf(x, y, width, height).fill(SOLID_COLOR);
		if (style === 'solid') {
			continue;
		}
		const surface =
			surfaces.get(style) ?? createSurface(image, style, edits.strength, getStyleArea(edits.boxes, style));
		surfaces.set(style, surface);
		const { pixels, scaleX, scaleY, isSmooth } = surface;
		pixels.scale(result, x, y, width, height, 0, 0, scaleX, scaleY, isSmooth ? BILINEAR : NEAREST);
	}

	return result;
};
