import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import { version } from '../../package.json' with { type: 'json' };
import { APP_ID, APP_NAME } from '../app-info.ts';

/**
 * Create the dialog with information about the application.
 *
 * @returns dialog, yet to be presented
 */
export const createAboutDialog = (): Adw.AboutDialog =>
	new Adw.AboutDialog({
		applicationIcon: APP_ID,
		applicationName: APP_NAME,
		developerName: 'Mary',
		version,
		comments: 'Hide parts of an image',
		copyright: '© 2026 Mary',
		licenseType: Gtk.License['0BSD'],
	});
