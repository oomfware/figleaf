import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import styles from './style.css';

/** Load the application's custom CSS and icons into the default display. */
export const loadStyle = (): void => {
	const display = Gdk.Display.get_default();
	if (display === null) {
		return;
	}
	const provider = new Gtk.CssProvider();
	provider.load_from_string(styles);
	Gtk.StyleContext.add_provider_for_display(display, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

	// the icons aren't installed when running from the source directory
	const data = Gio.File.new_for_uri(import.meta.url)
		.get_parent()
		?.get_parent()
		?.get_child('data')
		.get_path();
	if (data) {
		Gtk.IconTheme.get_for_display(display).add_search_path(data);
	}
};
