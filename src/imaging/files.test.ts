import { describe, expect, it } from 'vitest';

import { getFormat, SAVED_EXTENSIONS, suggestName } from './files.ts';

describe('getFormat', () => {
	it.each([
		['photo.png', 'png'],
		['photo.JPG', 'jpeg'],
		['photo.jpeg', 'jpeg'],
		['photo.min.webp', 'webp'],
	])('goes by the extension of %s', (name, format) => {
		expect(getFormat(name)).toBe(format);
	});

	it.each(['photo', 'photo.gif', 'photo.', '.png', 'photo.constructor', ''])('rejects "%s"', (name) => {
		expect(getFormat(name)).toBeNull();
	});
});

describe('suggestName', () => {
	it('keeps an extension that can be saved', () => {
		expect(suggestName('photo.min.JPG')).toBe('photo.min-redacted.JPG');
	});

	it('falls back to png', () => {
		expect(suggestName('photo.heic')).toBe('photo-redacted.png');
		expect(suggestName('photo')).toBe('photo-redacted.png');
		expect(suggestName(null)).toBe('redacted.png');
	});

	it('only suggests names that can be saved', () => {
		for (const extension of [...SAVED_EXTENSIONS, 'gif', '']) {
			expect(getFormat(suggestName(`photo.${extension}`))).not.toBeNull();
		}
	});
});
