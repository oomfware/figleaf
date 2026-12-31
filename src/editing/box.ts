/** Position in an image or on screen. */
export interface Point {
	/** distance from the left */
	x: number;
	/** distance from the top */
	y: number;
}

/** Dimensions of an image or widget. */
export interface Size {
	/** horizontal extent */
	width: number;
	/** vertical extent */
	height: number;
}

/** Area of an image or widget. */
export interface Rect extends Point, Size {}

/** How a box hides what is under it. */
export type BoxStyle = 'blur' | 'pixelate' | 'solid';

/** Area of an image to hide, in whole pixels. */
export interface Box extends Rect {
	/** identifier, unique within an image */
	id: number;
	/** how the area is hidden */
	style: BoxStyle;
}

/** Part of a box that can be dragged: its body, or the edges in the given compass direction. */
export type Grip = 'move' | 'n' | 's' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se';

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

// covers the pixels between two coordinates in either order, and always at least one
const spanBetween = (a: number, b: number, limit: number): [start: number, length: number] => {
	const start = clamp(Math.round(Math.min(a, b)), 0, limit - 1);
	const end = clamp(Math.round(Math.max(a, b)), start + 1, limit);
	return [start, end - start];
};

/**
 * Get the area between two opposite corners, limited to the image.
 *
 * @param from one corner
 * @param to opposite corner
 * @param image size of the image
 * @returns area in whole pixels, at least one pixel large
 */
export const rectBetween = (from: Point, to: Point, image: Size): Rect => {
	const [x, width] = spanBetween(from.x, to.x, image.width);
	const [y, height] = spanBetween(from.y, to.y, image.height);

	return { x, y, width, height };
};

/**
 * Get the smallest area that covers others.
 *
 * @param rects areas to cover, at least one
 * @returns area around all of them
 */
export const getBounds = (rects: readonly Rect[]): Rect => {
	const x = Math.min(...rects.map((rect) => rect.x));
	const y = Math.min(...rects.map((rect) => rect.y));
	const right = Math.max(...rects.map((rect) => rect.x + rect.width));
	const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
	return { x, y, width: right - x, height: bottom - y };
};

/**
 * Check whether an area covers another one.
 *
 * @param outer area that may be around the other one
 * @param inner area that may be covered
 * @returns whether no part of the inner area is outside of the outer one
 */
export const containsRect = (outer: Rect, inner: Rect): boolean => {
	return (
		inner.x >= outer.x &&
		inner.y >= outer.y &&
		inner.x + inner.width <= outer.x + outer.width &&
		inner.y + inner.height <= outer.y + outer.height
	);
};

/**
 * Move a box, keeping it within the image.
 *
 * @param box box to move
 * @param offset how far to move it
 * @param image size of the image
 * @returns moved box
 */
export const moveBox = (box: Box, offset: Point, image: Size): Box => {
	return {
		...box,
		x: clamp(Math.round(box.x + offset.x), 0, image.width - box.width),
		y: clamp(Math.round(box.y + offset.y), 0, image.height - box.height),
	};
};

/**
 * Drag a part of a box. Edges can be dragged past the opposite ones, which flips the box.
 *
 * @param box box as it was before dragging
 * @param grip part being dragged
 * @param offset how far it was dragged
 * @param image size of the image
 * @returns changed box
 */
export const dragBox = (box: Box, grip: Grip, offset: Point, image: Size): Box => {
	if (grip === 'move') {
		return moveBox(box, offset, image);
	}

	const from = { x: box.x, y: box.y };
	const to = { x: box.x + box.width, y: box.y + box.height };
	if (grip.includes('w')) {
		from.x += offset.x;
	}
	if (grip.includes('e')) {
		to.x += offset.x;
	}
	if (grip.includes('n')) {
		from.y += offset.y;
	}
	if (grip.includes('s')) {
		to.y += offset.y;
	}

	return { ...box, ...rectBetween(from, to, image) };
};

/**
 * Find which part of an area is at a position.
 *
 * @param rect area to look at
 * @param point position in the same coordinates
 * @param tolerance how far from an edge still counts as being on it
 * @returns part at the position, or null if it is outside
 */
export const findGrip = (rect: Rect, point: Point, tolerance: number): Grip | null => {
	const left = point.x - rect.x;
	const right = rect.x + rect.width - point.x;
	const top = point.y - rect.y;
	const bottom = rect.y + rect.height - point.y;
	if (Math.min(left, right, top, bottom) < -tolerance) {
		return null;
	}

	// small boxes need some room left in the middle for moving them
	const insideX = Math.min(tolerance, rect.width / 4);
	const insideY = Math.min(tolerance, rect.height / 4);

	let vertical: 'n' | 's' | '' = '';
	if (bottom <= insideY) {
		vertical = 's';
	} else if (top <= insideY) {
		vertical = 'n';
	}

	let horizontal: 'w' | 'e' | '' = '';
	if (right <= insideX) {
		horizontal = 'e';
	} else if (left <= insideX) {
		horizontal = 'w';
	}

	return `${vertical}${horizontal}` || 'move';
};
