import Adw from 'gi://Adw';

const createSection = (title: string, items: readonly Adw.ShortcutsItem[]): Adw.ShortcutsSection => {
	const section = new Adw.ShortcutsSection({ title });
	for (const item of items) {
		section.add(item);
	}
	return section;
};

/** Keyboard shortcuts of actions. */
export const ACCELERATORS: Readonly<Record<string, readonly string[]>> = {
	'win.open': ['<Control>o'],
	'win.paste': ['<Control>v'],
	'win.save': ['<Control>s'],
	'win.save-as': ['<Control><Shift>s'],
	'win.copy': ['<Control>c'],
	'win.undo': ['<Control>z'],
	'win.redo': ['<Control><Shift>z', '<Control>y'],
	'win.delete-box': ['Delete', 'BackSpace'],
	'win.zoom-in': ['<Control>plus', '<Control>equal', '<Control>KP_Add'],
	'win.zoom-out': ['<Control>minus', '<Control>KP_Subtract'],
	'win.zoom-fit': ['<Control>0', '<Control>KP_0'],
	'win.zoom-original': ['<Control>1', '<Control>KP_1'],
	'win.shortcuts': ['<Control>question'],
	'window.close': ['<Control>w'],
	'app.quit': ['<Control>q'],
};

/**
 * Create the dialog listing keyboard shortcuts.
 *
 * @returns dialog, yet to be presented
 */
export const createShortcutsDialog = (): Adw.ShortcutsDialog => {
	const dialog = new Adw.ShortcutsDialog();
	dialog.add(
		createSection('General', [
			Adw.ShortcutsItem.new_from_action('Open', 'win.open'),
			Adw.ShortcutsItem.new_from_action('Paste', 'win.paste'),
			Adw.ShortcutsItem.new_from_action('Save', 'win.save'),
			Adw.ShortcutsItem.new_from_action('Save As', 'win.save-as'),
			Adw.ShortcutsItem.new_from_action('Copy', 'win.copy'),
			Adw.ShortcutsItem.new_from_action('Keyboard Shortcuts', 'win.shortcuts'),
			Adw.ShortcutsItem.new_from_action('Close Window', 'window.close'),
			Adw.ShortcutsItem.new_from_action('Quit', 'app.quit'),
		]),
	);
	dialog.add(
		createSection('Boxes', [
			Adw.ShortcutsItem.new_from_action('Undo', 'win.undo'),
			Adw.ShortcutsItem.new_from_action('Redo', 'win.redo'),
			Adw.ShortcutsItem.new_from_action('Delete', 'win.delete-box'),
			Adw.ShortcutsItem.new('Move', 'Left Right Up Down'),
			Adw.ShortcutsItem.new('Move Further', '<Shift>Left <Shift>Right <Shift>Up <Shift>Down'),
			Adw.ShortcutsItem.new('Deselect', 'Escape'),
		]),
	);
	dialog.add(
		createSection('View', [
			Adw.ShortcutsItem.new_from_action('Zoom In', 'win.zoom-in'),
			Adw.ShortcutsItem.new_from_action('Zoom Out', 'win.zoom-out'),
			Adw.ShortcutsItem.new_from_action('Fit to Window', 'win.zoom-fit'),
			Adw.ShortcutsItem.new_from_action('Actual Size', 'win.zoom-original'),
			Adw.ShortcutsItem.new('Hold to Move the Image by Dragging', 'space'),
		]),
	);
	return dialog;
};
