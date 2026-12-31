import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { flatten } from './render.ts';

Gio._promisify(Gio.File.prototype, 'read_async', 'read_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Gio.InputStream.prototype, 'close_async', 'close_finish');

/** File format that images can be saved in. */
export type ImageFormat = 'png' | 'jpeg' | 'webp';

const FORMATS_BY_EXTENSION = new Map<string, ImageFormat>([
	['png', 'png'],
	['jpg', 'jpeg'],
	['jpeg', 'jpeg'],
	['webp', 'webp'],
]);

/** Extensions of the files that images can be saved in. */
export const SAVED_EXTENSIONS: readonly string[] = [...FORMATS_BY_EXTENSION.keys()];

const splitName = (name: string): [stem: string, extension: string] => {
	const dot = name.lastIndexOf('.');

	return dot > 0 ? [name.slice(0, dot), name.slice(dot + 1)] : [name, ''];
};

/**
 * Get the format to save a file in.
 *
 * @param name name of the file
 * @returns format matching the extension, or null if images can't be saved in it
 */
export const getFormat = (name: string): ImageFormat | null => {
	return FORMATS_BY_EXTENSION.get(splitName(name)[1].toLowerCase()) ?? null;
};

/**
 * Suggest a name for the edited version of an image, so that saving it doesn't replace the original.
 *
 * @param name name of the original file, or null if it isn't from one
 * @returns name with an extension that images can be saved as
 */
export const suggestName = (name: string | null): string => {
	if (name === null) {
		return 'redacted.png';
	}

	const [stem, extension] = splitName(name);

	return `${stem}-redacted.${getFormat(name) === null ? 'png' : extension}`;
};

// the types of these methods don't cover `Gio._promisify`
const decode = (stream: Gio.InputStream): Promise<GdkPixbuf.Pixbuf> => {
	return new Promise((resolve, reject) => {
		GdkPixbuf.Pixbuf.new_from_stream_async(stream, null, (_source, result) => {
			try {
				resolve(GdkPixbuf.Pixbuf.new_from_stream_finish(result));
			} catch (error) {
				reject(error);
			}
		});
	});
};

const encode = (
	image: GdkPixbuf.Pixbuf,
	stream: Gio.OutputStream,
	format: ImageFormat,
	options: Readonly<Record<string, string>>,
): Promise<void> => {
	return new Promise((resolve, reject) => {
		const keys = Object.keys(options);
		const values = Object.values(options);

		image.save_to_streamv_async(stream, format, keys, values, null, (_source, result) => {
			try {
				GdkPixbuf.Pixbuf.save_to_stream_finish(result);
				resolve();
			} catch (error) {
				reject(error);
			}
		});
	});
};

/**
 * Read an image from a file.
 *
 * @param file file to read
 * @returns image, turned the way it is meant to be seen
 * @throws {GLib.Error} if the file can't be read as an image
 * @throws {Error} if there isn't enough memory
 */
export const readImage = async (file: Gio.File): Promise<GdkPixbuf.Pixbuf> => {
	const stream = await file.read_async(GLib.PRIORITY_DEFAULT, null);

	let image: GdkPixbuf.Pixbuf;
	try {
		image = await decode(stream);
	} finally {
		await stream.close_async(GLib.PRIORITY_DEFAULT, null);
	}

	// the orientation tag that cameras write is lost when saving
	const turned = image.apply_embedded_orientation();
	if (turned === null) {
		throw new Error('not enough memory to turn the image');
	}

	return turned;
};

/**
 * Write an image to a file, replacing its contents.
 *
 * @param file file to write
 * @param image image to write
 * @param format format to write it in
 * @throws {GLib.Error} if the image can't be encoded or the file can't be written
 * @throws {Error} if there isn't enough memory
 */
export const writeImage = async (
	file: Gio.File,
	image: GdkPixbuf.Pixbuf,
	format: ImageFormat,
): Promise<void> => {
	const isJpeg = format === 'jpeg';
	const source = isJpeg ? flatten(image, 0xffffff) : image;
	const options: Record<string, string> = isJpeg ? { quality: '92' } : {};

	// encoded up front, so that failing to do so leaves an existing file alone
	const stream = Gio.MemoryOutputStream.new_resizable();
	await encode(source, stream, format, options);
	stream.close(null);

	// a backup would be a copy of the original when replacing it
	const shouldBackUp = false;

	await file.replace_contents_bytes_async(
		stream.steal_as_bytes(),
		null,
		shouldBackUp,
		Gio.FileCreateFlags.NONE,
		null,
	);
};
