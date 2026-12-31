import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import { ACCELERATORS } from './shortcuts.ts';
import { loadStyle } from './style.ts';
import { MainWindow } from './window.ts';

/** The GtkApplication, owning a window for every image. */
export class Application extends Adw.Application {
	/** Loads the custom styles and sets the keyboard shortcuts of the window's actions. */
	vfunc_startup(): void {
		super.vfunc_startup();
		loadStyle();
		for (const [action, accelerators] of Object.entries(ACCELERATORS)) {
			this.set_accels_for_action(action, [...accelerators]);
		}
		const quit = new Gio.SimpleAction({ name: 'quit' });
		quit.connect('activate', () => {
			// closing lets each window ask about its unsaved changes
			for (const window of this.get_windows()) {
				window.close();
			}
		});
		this.add_action(quit);
	}

	/** Presents the current window, creating one if none is open. */
	vfunc_activate(): void {
		const window = this.activeWindow ?? new MainWindow({ application: this });
		window.present();
	}

	/**
	 * Opens images in windows of their own, starting with the current one if it has none yet.
	 *
	 * @param files images to open
	 */
	vfunc_open(files: Gio.File[]): void {
		const current = this.activeWindow;
		let reusable = current instanceof MainWindow && current.isEmpty ? current : null;
		for (const file of files) {
			const window = reusable ?? new MainWindow({ application: this });
			reusable = null;
			window.present();
			void window.openFile(file);
		}
	}

	static {
		GObject.registerClass({ GTypeName: 'FigleafApplication' }, this);
	}
}
