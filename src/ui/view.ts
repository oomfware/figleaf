import type { Point, Rect, Size } from '../editing/box.ts';

const MARGIN = 24;
/** Largest size of an image pixel on screen. */
export const MAX_SCALE = 32;

/** Where an image is on screen. */
export interface View extends Point {
	/** size of an image pixel on screen */
	scale: number;
}

/** Which part of an image to show. */
export interface Zoom {
	/** size of an image pixel on screen */
	scale: number;
	/** position in the image to show in the middle */
	center: Point;
}

const getFitScale = (image: Size, viewport: Size): number => {
	const scaleX = (viewport.width - MARGIN * 2) / image.width;
	const scaleY = (viewport.height - MARGIN * 2) / image.height;
	return Math.max(Math.min(scaleX, scaleY, 1), Number.EPSILON);
};

const placeAxis = (length: number, viewport: number, center: number): number => {
	const spare = viewport - length;
	if (spare >= MARGIN * 2) {
		return spare / 2;
	}
	return Math.min(Math.max(viewport / 2 - center, spare - MARGIN), MARGIN);
};

/**
 * Place an image on screen, without leaving more empty space around it than necessary.
 *
 * @param image size of the image
 * @param viewport size of the area to show it in
 * @param zoom part to show, or null to fit all of it
 * @returns placement of the image
 */
export const placeImage = (image: Size, viewport: Size, zoom: Zoom | null): View => {
	const scale = Math.max(getFitScale(image, viewport), zoom?.scale ?? 0);
	const center = zoom?.center ?? { x: image.width / 2, y: image.height / 2 };
	return {
		x: placeAxis(image.width * scale, viewport.width, center.x * scale),
		y: placeAxis(image.height * scale, viewport.height, center.y * scale),
		scale,
	};
};

/**
 * Convert a position on screen to one in the image.
 *
 * @param view where the image is
 * @param point position on screen
 * @returns position in the image
 */
export const toImage = (view: View, point: Point): Point => ({
	x: (point.x - view.x) / view.scale,
	y: (point.y - view.y) / view.scale,
});

/**
 * Convert an area of the image to one on screen.
 *
 * @param view where the image is
 * @param rect area of the image
 * @returns area on screen
 */
export const toScreen = (view: View, rect: Rect): Rect => ({
	x: view.x + rect.x * view.scale,
	y: view.y + rect.y * view.scale,
	width: rect.width * view.scale,
	height: rect.height * view.scale,
});

const toZoom = (view: View, viewport: Size): Zoom => ({
	scale: view.scale,
	center: toImage(view, { x: viewport.width / 2, y: viewport.height / 2 }),
});

/**
 * Zoom while keeping what is under a position on screen in place.
 *
 * @param image size of the image
 * @param viewport size of the area it is shown in
 * @param zoom part that is shown now
 * @param scale size an image pixel should have on screen
 * @param anchor position on screen
 * @returns part to show, or null if all of it fits
 */
export const zoomAround = (
	image: Size,
	viewport: Size,
	zoom: Zoom | null,
	scale: number,
	anchor: Point,
): Zoom | null => {
	const fit = getFitScale(image, viewport);
	if (scale <= fit) {
		return null;
	}
	const view = placeImage(image, viewport, zoom);
	const limited = Math.min(scale, MAX_SCALE);
	const ratio = limited / view.scale;
	const moved = {
		x: anchor.x - (anchor.x - view.x) * ratio,
		y: anchor.y - (anchor.y - view.y) * ratio,
		scale: limited,
	};
	return toZoom(moved, viewport);
};

/**
 * Move an image on screen, as far as there is more of it to show.
 *
 * @param image size of the image
 * @param viewport size of the area it is shown in
 * @param zoom part that is shown now
 * @param offset distance to move it on screen
 * @returns part to show, or null if all of it fits
 */
export const panBy = (image: Size, viewport: Size, zoom: Zoom | null, offset: Point): Zoom | null => {
	if (zoom === null) {
		return null;
	}
	const { x, y, scale } = placeImage(image, viewport, zoom);
	const moved = toZoom({ x: x + offset.x, y: y + offset.y, scale }, viewport);
	// going past an edge must not have to be undone when moving back
	return toZoom(placeImage(image, viewport, moved), viewport);
};
