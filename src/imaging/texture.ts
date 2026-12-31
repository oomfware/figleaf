import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';

/**
 * Convert an image for showing it or putting it on the clipboard.
 *
 * @param image image to convert
 * @returns texture with the same pixels
 */
export const toTexture = (image: GdkPixbuf.Pixbuf): Gdk.Texture => {
	return Gdk.MemoryTexture.new(
		image.width,
		image.height,
		image.hasAlpha ? Gdk.MemoryFormat.R8G8B8A8 : Gdk.MemoryFormat.R8G8B8,
		image.read_pixel_bytes(),
		image.rowstride,
	);
};

/**
 * Convert an image that came from the clipboard or another application.
 *
 * @param texture texture to convert
 * @returns image with the same pixels
 */
export const fromTexture = (texture: Gdk.Texture): GdkPixbuf.Pixbuf => {
	const downloader = Gdk.TextureDownloader.new(texture);
	downloader.set_format(Gdk.MemoryFormat.R8G8B8A8);

	const [bytes, stride] = downloader.download_bytes();

	return GdkPixbuf.Pixbuf.new_from_bytes(
		bytes,
		GdkPixbuf.Colorspace.RGB,
		true,
		8,
		texture.width,
		texture.height,
		stride,
	);
};
