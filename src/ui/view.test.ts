import { describe, expect, it } from 'vitest';

import { panBy, placeImage, toImage, zoomAround } from './view.ts';

const viewport = { width: 1048, height: 848 };
const image = { width: 2000, height: 1000 };

describe('placeImage', () => {
	it('fits large images and centers them', () => {
		expect(placeImage(image, viewport, null)).toEqual({ x: 24, y: 174, scale: 0.5 });
	});

	it('does not enlarge small images', () => {
		expect(placeImage({ width: 100, height: 100 }, viewport, null).scale).toBe(1);
	});
});

describe('zoomAround', () => {
	it('keeps the anchor in place', () => {
		const anchor = { x: 500, y: 400 };
		const before = placeImage(image, viewport, null);
		const zoom = zoomAround(image, viewport, null, 4, anchor);
		const after = placeImage(image, viewport, zoom);
		expect(after.scale).toBe(4);
		const expected = toImage(before, anchor);
		const actual = toImage(after, anchor);
		expect(actual.x).toBeCloseTo(expected.x);
		expect(actual.y).toBeCloseTo(expected.y);
	});

	it('goes back to fitting when zooming out all the way', () => {
		const anchor = { x: 0, y: 0 };
		const zoom = zoomAround(image, viewport, null, 4, anchor);
		expect(zoomAround(image, viewport, zoom, 0.1, anchor)).toBeNull();
	});

	it('has an upper limit', () => {
		expect(zoomAround(image, viewport, null, 1000, { x: 0, y: 0 })?.scale).toBe(32);
	});
});

describe('panBy', () => {
	it('stops at the edges, without having to go back as far', () => {
		const zoom = zoomAround(image, viewport, null, 2, { x: 524, y: 424 });
		const atEdge = panBy(image, viewport, zoom, { x: 99999, y: 0 });
		expect(placeImage(image, viewport, atEdge).x).toBeCloseTo(24);
		const back = panBy(image, viewport, atEdge, { x: -10, y: 0 });
		expect(placeImage(image, viewport, back).x).toBeCloseTo(14);
	});

	it('does nothing when all of the image fits', () => {
		expect(panBy(image, viewport, null, { x: 50, y: 50 })).toBeNull();
	});
});
