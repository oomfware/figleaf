import { describe, expect, it } from 'vitest';

import { type Box, dragBox, findGrip, moveBox, rectBetween } from './box.ts';

const image = { width: 100, height: 80 };
const box: Box = { id: 1, style: 'blur', x: 20, y: 20, width: 40, height: 20 };

describe('rectBetween', () => {
	it('accepts corners in any order', () => {
		const expected = { x: 10, y: 5, width: 20, height: 10 };
		expect(rectBetween({ x: 10, y: 5 }, { x: 30, y: 15 }, image)).toEqual(expected);
		expect(rectBetween({ x: 30, y: 5 }, { x: 10, y: 15 }, image)).toEqual(expected);
	});

	it('stays within the image', () => {
		expect(rectBetween({ x: -50, y: -50 }, { x: 500, y: 500 }, image)).toEqual({ x: 0, y: 0, ...image });
	});

	it('covers at least one pixel, even past the far edge', () => {
		expect(rectBetween({ x: 200, y: 200 }, { x: 200, y: 200 }, image)).toEqual({
			x: 99,
			y: 79,
			width: 1,
			height: 1,
		});
	});
});

describe('moveBox', () => {
	it('keeps its size at the edges of the image', () => {
		expect(moveBox(box, { x: 500, y: -500 }, image)).toEqual({ ...box, x: 60, y: 0 });
	});
});

describe('dragBox', () => {
	it('only moves the dragged edges', () => {
		expect(dragBox(box, 'e', { x: 5, y: 5 }, image)).toEqual({ ...box, width: 45 });
		expect(dragBox(box, 'nw', { x: 5, y: -5 }, image)).toEqual({
			...box,
			x: 25,
			y: 15,
			width: 35,
			height: 25,
		});
	});

	it('flips when an edge passes the opposite one', () => {
		expect(dragBox(box, 'w', { x: 50, y: 0 }, image)).toEqual({ ...box, x: 60, width: 10 });
	});
});

describe('findGrip', () => {
	it('finds corners, edges, and the body', () => {
		expect(findGrip(box, { x: 18, y: 18 }, 5)).toBe('nw');
		expect(findGrip(box, { x: 62, y: 41 }, 5)).toBe('se');
		expect(findGrip(box, { x: 40, y: 18 }, 5)).toBe('n');
		expect(findGrip(box, { x: 40, y: 30 }, 5)).toBe('move');
		expect(findGrip(box, { x: 10, y: 30 }, 5)).toBeNull();
	});

	it('leaves room for moving small boxes', () => {
		expect(findGrip({ x: 0, y: 0, width: 8, height: 8 }, { x: 4, y: 4 }, 10)).toBe('move');
	});
});
