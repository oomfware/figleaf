import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import type GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';

import { APP_ID, APP_NAME } from '../app-info.ts';
import type { BoxStyle } from '../editing/box.ts';
import { Editor } from '../editing/editor.ts';
import { getFormat, readImage, SAVED_EXTENSIONS, suggestName, writeImage } from '../imaging/files.ts';
import { renderEdits } from '../imaging/render.ts';
import { fromTexture, toTexture } from '../imaging/texture.ts';
import { getErrorMessage } from '../lib/errors.ts';

import { createAboutDialog } from './about.ts';
import { Canvas } from './canvas.ts';
import blurIcon from './icons/blur.svg';
import pixelateIcon from './icons/pixelate.svg';
import solidIcon from './icons/solid.svg';
import { createShortcutsDialog } from './shortcuts.ts';

Gio._promisify(Adw.AlertDialog.prototype, 'choose', 'choose_finish');
Gio._promisify(Gdk.Clipboard.prototype, 'read_value_async', 'read_value_finish');
Gio._promisify(Gtk.FileDialog.prototype, 'open', 'open_finish');
Gio._promisify(Gtk.FileDialog.prototype, 'save', 'save_finish');

const MIN_STRENGTH = 6;
const MAX_STRENGTH = 80;
// for the first image, later ones keep what was last used
const DEFAULT_STRENGTH = 20;
const DEFAULT_STYLE: BoxStyle = 'blur';

const STYLES: readonly { style: BoxStyle; label: string; icon: string }[] = [
	{ style: 'blur', label: 'Blur', icon: blurIcon },
	{ style: 'pixelate', label: 'Pixelate', icon: pixelateIcon },
	{ style: 'solid', label: 'Solid', icon: solidIcon },
];

/** Image being edited. */
interface OpenImage {
	/** file it was read from, or null if it came from elsewhere */
	source: Gio.File | null;
	/** original pixels */
	pixels: GdkPixbuf.Pixbuf;
	/** edits made to it */
	editor: Editor;
	/** file it was last saved to */
	target: Gio.File | null;
}

const createMenu = (): Gio.Menu => {
	const menu = new Gio.Menu();
	const sections = [
		[
			['_Open…', 'win.open'],
			['_Paste', 'win.paste'],
			['Save _As…', 'win.save-as'],
		],
		[
			['_Keyboard Shortcuts', 'win.shortcuts'],
			[`_About ${APP_NAME}`, 'win.about'],
		],
	] as const;
	for (const items of sections) {
		const section = new Gio.Menu();
		for (const [label, action] of items) {
			const item = Gio.MenuItem.new(label, action);
			item.set_attribute_value('hidden-when', GLib.Variant.new_string('action-disabled'));
			section.append_item(item);
		}
		menu.append_section(null, section);
	}
	return menu;
};

const createButton = (iconName: string, tooltipText: string, actionName: string): Gtk.Button =>
	new Gtk.Button({ iconName, tooltipText, actionName });

const createHistoryControls = (): Gtk.Box => {
	const box = new Gtk.Box({ spacing: 6 });
	box.append(createButton('edit-undo-symbolic', 'Undo', 'win.undo'));
	box.append(createButton('edit-redo-symbolic', 'Redo', 'win.redo'));
	return box;
};

const isDismissed = (error: unknown): boolean =>
	error instanceof GLib.Error &&
	(error.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED) ||
		error.matches(Gtk.DialogError, Gtk.DialogError.CANCELLED));

/** What the main window needs. */
export interface MainWindowOptions {
	/** application that owns the window */
	application: Adw.Application;
}

/** Window for editing an image. */
export class MainWindow extends Adw.ApplicationWindow {
	readonly #canvas = new Canvas();
	readonly #stack = new Gtk.Stack({ transitionType: Gtk.StackTransitionType.CROSSFADE });
	readonly #toastOverlay = new Adw.ToastOverlay();
	readonly #headerControls = [
		createHistoryControls(),
		createButton('edit-copy-symbolic', 'Copy', 'win.copy'),
		createButton('document-save-symbolic', 'Save', 'win.save'),
	] as const;
	readonly #wideHistory = new Gtk.Box();
	readonly #styleToggles = new Adw.ToggleGroup({ valign: Gtk.Align.CENTER, cssClasses: ['flat'] });
	readonly #strengthControls = new Gtk.Box({ spacing: 6 });
	readonly #strengthScale = Gtk.Scale.new_with_range(
		Gtk.Orientation.HORIZONTAL,
		MIN_STRENGTH,
		MAX_STRENGTH,
		1,
	);
	readonly #zoomLabel = new Gtk.Label({ widthChars: 5, cssClasses: ['numeric'] });
	readonly #toolbar = new Adw.ToolbarView({ content: this.#toastOverlay, revealBottomBars: false });
	#image: OpenImage | null = null;
	#isAsking = false;

	constructor({ application }: MainWindowOptions) {
		super({
			application,
			title: APP_NAME,
			defaultWidth: 900,
			defaultHeight: 680,
			widthRequest: 360,
			heightRequest: 294,
		});
		this.#addActions();
		this.#toolbar.add_top_bar(this.#createHeader());
		this.#toolbar.add_bottom_bar(this.#createEditBar());
		this.#stack.add_child(this.#createEmptyPage());
		this.#stack.add_child(this.#canvas);
		this.#toastOverlay.child = this.#createDropOverlay(this.#stack);
		this.content = this.#toolbar;
		this.#canvas.subscribe(() => this.#updateZoomControls());
		this.connect('close-request', () => {
			if (this.#image?.editor.isModified) {
				void this.#closeAfterAsking();
				return Gdk.EVENT_STOP;
			}
			return Gdk.EVENT_PROPAGATE;
		});
		this.#updateImageControls();
		this.#updateZoomControls();
		this.#updateEditControls();
	}

	/** Whether no image is open. */
	get isEmpty(): boolean {
		return this.#image === null;
	}

	// #region layout
	#createHeader(): Adw.HeaderBar {
		const [history, copy, save] = this.#headerControls;
		const header = new Adw.HeaderBar();
		// hidden separately from its contents, which only depend on whether there is an image
		this.#wideHistory.append(history);
		header.pack_start(this.#wideHistory);
		header.pack_end(
			new Gtk.MenuButton({
				iconName: 'open-menu-symbolic',
				tooltipText: 'Main Menu',
				menuModel: createMenu(),
				primary: true,
			}),
		);
		header.pack_end(save);
		header.pack_end(copy);
		return header;
	}

	#createEditBar(): Gtk.Widget {
		for (const { style, label, icon } of STYLES) {
			const image = new Gtk.Image({ paintable: Gtk.Svg.new_from_bytes(new TextEncoder().encode(icon)) });
			this.#styleToggles.add(new Adw.Toggle({ name: style, label, tooltip: label, child: image }));
		}
		this.#styleToggles.connect('notify::active-name', () => {
			const editor = this.#image?.editor;
			const style = STYLES[this.#styleToggles.active]?.style;
			if (editor !== undefined && style !== undefined && style !== editor.style) {
				editor.setStyle(style);
			}
		});

		this.#strengthScale.hexpand = true;
		this.#strengthScale.widthRequest = 80;
		this.#strengthScale.update_property([Gtk.AccessibleProperty.LABEL], ['Strength']);
		this.#strengthScale.connect('value-changed', () => {
			this.#image?.editor.setStrength(Math.round(this.#strengthScale.get_value()));
		});

		this.#strengthControls.append(new Gtk.Label({ label: 'Strength' }));
		this.#strengthControls.append(this.#strengthScale);

		const boxControls = new Gtk.Box({ spacing: 6, hexpand: true });
		boxControls.append(this.#styleToggles);
		boxControls.append(this.#strengthControls);
		boxControls.append(createButton('user-trash-symbolic', 'Delete Box', 'win.delete-box'));

		const zoomControls = new Gtk.Box({ spacing: 6 });
		zoomControls.append(createButton('zoom-out-symbolic', 'Zoom Out', 'win.zoom-out'));
		const fitButton = new Gtk.Button({
			child: this.#zoomLabel,
			tooltipText: 'Fit to Window',
			actionName: 'win.zoom-fit',
		});
		// toolbars only do this for buttons with icons
		fitButton.add_css_class('flat');
		zoomControls.append(fitButton);
		zoomControls.append(createButton('zoom-in-symbolic', 'Zoom In', 'win.zoom-in'));

		const bar = new Gtk.Box({ spacing: 18, cssClasses: ['toolbar'] });
		const narrowHistory = createHistoryControls();
		narrowHistory.visible = false;
		const viewControls = new Gtk.Box({ spacing: 18, halign: Gtk.Align.CENTER });
		viewControls.append(narrowHistory);
		viewControls.append(zoomControls);
		bar.append(boxControls);
		bar.append(viewControls);
		const narrow = Adw.Breakpoint.new(Adw.BreakpointCondition.parse('max-width: 560sp'));
		narrow.add_setter(bar, 'orientation', Gtk.Orientation.VERTICAL);
		narrow.add_setter(bar, 'spacing', 6);
		narrow.add_setter(narrowHistory, 'visible', true);
		narrow.add_setter(this.#wideHistory, 'visible', false);
		this.add_breakpoint(narrow);
		return new Adw.Clamp({ child: bar, maximumSize: 640 });
	}

	#createEmptyPage(): Adw.StatusPage {
		return new Adw.StatusPage({
			iconName: APP_ID,
			title: 'Redact an Image',
			description: 'Drag and drop or paste one here',
			child: new Gtk.Button({
				label: '_Open Image…',
				useUnderline: true,
				actionName: 'win.open',
				halign: Gtk.Align.CENTER,
				cssClasses: ['pill', 'suggested-action'],
			}),
		});
	}

	#updateImageControls(): void {
		const hasImage = this.#image !== null;
		for (const name of ['save', 'save-as', 'copy', 'zoom-fit', 'zoom-original']) {
			this.#setActionEnabled(name, hasImage);
		}
		for (const control of this.#headerControls) {
			control.visible = hasImage;
		}
	}

	#updateZoomControls(): void {
		const hasImage = this.#image !== null;
		this.#setActionEnabled('zoom-in', hasImage && this.#canvas.canZoomIn);
		this.#setActionEnabled('zoom-out', hasImage && this.#canvas.canZoomOut);
		this.#zoomLabel.label = `${Math.round(this.#canvas.scale * 100)}%`;
	}

	#updateEditControls(): void {
		const editor = this.#image?.editor;
		this.#setActionEnabled('undo', editor?.canUndo ?? false);
		this.#setActionEnabled('redo', editor?.canRedo ?? false);
		this.#setActionEnabled('delete-box', editor !== undefined && editor.selected !== null);
		if (editor !== undefined) {
			this.#styleToggles.activeName = editor.style;
			this.#strengthScale.set_value(editor.edits.strength);
			this.#strengthControls.sensitive = editor.usesStrength;
		}
	}

	#updateTitle(): void {
		const file = this.#image?.target ?? this.#image?.source;
		this.title = file?.get_basename() ?? 'Untitled Image';
	}

	#showToast(title: string): void {
		this.#toastOverlay.add_toast(new Adw.Toast({ title, useMarkup: false }));
	}

	#showError(heading: string, error: unknown): void {
		const alert = new Adw.AlertDialog({ heading, body: getErrorMessage(error) });
		alert.add_response('close', '_Close');
		alert.present(this);
	}
	// #endregion

	// #region input
	#createDropOverlay(child: Gtk.Widget): Gtk.Widget {
		const page = new Adw.StatusPage({
			iconName: 'image-x-generic-symbolic',
			title: 'Drop Image Here',
			cssClasses: ['drop-page'],
		});
		const revealer = new Gtk.Revealer({
			child: new Adw.Bin({ child: page, cssClasses: ['background'] }),
			transitionType: Gtk.RevealerTransitionType.CROSSFADE,
			canTarget: false,
		});
		const overlay = new Gtk.Overlay({ child, cssClasses: ['drop-area'] });
		overlay.add_overlay(revealer);

		const target = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
		target.set_gtypes([Gdk.FileList.$gtype, Gdk.Texture.$gtype]);
		target.connect('enter', () => {
			revealer.revealChild = true;
			return Gdk.DragAction.COPY;
		});
		target.connect('leave', () => {
			revealer.revealChild = false;
		});
		target.connect('drop', (_target, value: unknown) => {
			revealer.revealChild = false;
			void this.#openValue(value);
			return true;
		});
		overlay.add_controller(target);
		return overlay;
	}

	async #openValue(value: unknown): Promise<void> {
		if (value instanceof Gdk.Texture) {
			if (await this.#confirmReplacing()) {
				this.#showImage(fromTexture(value), null);
			}
			return;
		}
		const file = value instanceof Gdk.FileList ? value.get_files()[0] : undefined;
		if (file !== undefined) {
			await this.openFile(file);
		}
	}

	/**
	 * Open an image, asking about unsaved changes to the current one first.
	 *
	 * @param file file to open
	 */
	async openFile(file: Gio.File): Promise<void> {
		try {
			const pixels = await readImage(file);
			if (await this.#confirmReplacing()) {
				this.#showImage(pixels, file);
			}
		} catch (error) {
			this.#showError('Can’t Open Image', error);
		}
	}

	async #chooseFile(): Promise<void> {
		const filter = new Gtk.FileFilter({ name: 'Images' });
		filter.add_mime_type('image/*');
		const filters = new Gio.ListStore({ itemType: Gtk.FileFilter.$gtype });
		filters.append(filter);
		const dialog = new Gtk.FileDialog({ title: 'Open Image', filters, defaultFilter: filter });
		try {
			const file = await dialog.open(this, null);
			if (file !== null) {
				await this.openFile(file);
			}
		} catch (error) {
			if (!isDismissed(error)) {
				this.#showError('Can’t Open Image', error);
			}
		}
	}

	async #paste(): Promise<void> {
		const clipboard = this.get_clipboard();
		const type = [Gdk.Texture.$gtype, Gdk.FileList.$gtype].find((gtype) =>
			clipboard.formats.contain_gtype(gtype),
		);
		if (type === undefined) {
			this.#showToast('No image to paste');
			return;
		}
		try {
			await this.#openValue(await clipboard.read_value_async(type, GLib.PRIORITY_DEFAULT, null));
		} catch (error) {
			this.#showError('Can’t Paste Image', error);
		}
	}

	#showImage(pixels: GdkPixbuf.Pixbuf, source: Gio.File | null): void {
		const previous = this.#image?.editor;
		const editor = new Editor(
			{ width: pixels.width, height: pixels.height },
			previous?.edits.strength ?? DEFAULT_STRENGTH,
			previous?.style ?? DEFAULT_STYLE,
		);
		this.#image = { source, pixels, editor, target: null };
		editor.subscribe(() => this.#updateEditControls());
		this.#canvas.setImage(pixels, editor);
		this.#stack.visibleChild = this.#canvas;
		this.#toolbar.revealBottomBars = true;
		this.#toolbar.topBarStyle = Adw.ToolbarStyle.RAISED_BORDER;
		this.#toolbar.bottomBarStyle = Adw.ToolbarStyle.RAISED_BORDER;
		this.#updateTitle();
		this.#updateImageControls();
		this.#updateEditControls();
		this.#canvas.grab_focus();
	}
	// #endregion

	// #region output
	async #save(): Promise<boolean> {
		const image = this.#image;
		// the original is only replaced when explicitly chosen in the dialog
		return image?.target ? await this.#saveTo(image, image.target) : await this.#saveAs();
	}

	async #saveAs(): Promise<boolean> {
		const image = this.#image;
		if (image === null) {
			return false;
		}
		const latest = image.target ?? image.source;
		const dialog = new Gtk.FileDialog({
			title: 'Save Image',
			initialName: image.target?.get_basename() ?? suggestName(image.source?.get_basename() ?? null),
		});
		const folder = latest?.get_parent() ?? null;
		if (folder !== null) {
			dialog.initialFolder = folder;
		}
		try {
			const file = await dialog.save(this, null);
			return file !== null && (await this.#saveTo(image, file));
		} catch (error) {
			if (!isDismissed(error)) {
				this.#showError('Can’t Save Image', error);
			}
			return false;
		}
	}

	async #saveTo(image: OpenImage, file: Gio.File): Promise<boolean> {
		const name = file.get_basename() ?? '';
		const format = getFormat(name);
		if (format === null) {
			const extensions = SAVED_EXTENSIONS.map((extension) => `.${extension}`);
			const list = new Intl.ListFormat('en', { type: 'disjunction' }).format(extensions);
			this.#showError('Can’t Save Image', `The file name has to end in ${list}.`);
			return false;
		}
		const { edits } = image.editor;
		try {
			await writeImage(file, renderEdits(image.pixels, edits), format);
		} catch (error) {
			this.#showError('Can’t Save Image', error);
			return false;
		}
		image.target = file;
		this.#updateTitle();
		image.editor.markSaved(edits);
		this.#showToast(`Saved as “${name}”`);
		return true;
	}

	#copy(): void {
		const image = this.#image;
		if (image === null) {
			return;
		}
		const { edits } = image.editor;
		// other applications are only offered values of exactly this type, not its subclasses
		const value = new GObject.Value();
		value.init(Gdk.Texture.$gtype);
		try {
			value.set_object(toTexture(renderEdits(image.pixels, edits)));
		} catch (error) {
			this.#showError('Can’t Copy Image', error);
			return;
		}
		this.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(value));
		image.editor.markSaved(edits);
		this.#showToast('Image copied');
	}

	async #confirmReplacing(): Promise<boolean> {
		if (!this.#image?.editor.isModified) {
			return true;
		}
		// already asking about something else
		if (this.#isAsking) {
			return false;
		}
		const dialog = new Adw.AlertDialog({
			heading: 'Save Changes?',
			body: 'The boxes you added will be lost if you don’t save the image',
			closeResponse: 'cancel',
			defaultResponse: 'save',
		});
		dialog.add_response('cancel', '_Cancel');
		dialog.add_response('discard', '_Discard');
		dialog.add_response('save', '_Save');
		dialog.set_response_appearance('discard', Adw.ResponseAppearance.DESTRUCTIVE);
		dialog.set_response_appearance('save', Adw.ResponseAppearance.SUGGESTED);
		this.#isAsking = true;
		const response = await dialog.choose(this, null);
		this.#isAsking = false;
		return response === 'discard' || (response === 'save' && (await this.#save()));
	}

	async #closeAfterAsking(): Promise<void> {
		if (await this.#confirmReplacing()) {
			this.destroy();
		}
	}
	// #endregion

	// #region actions
	#addActions(): void {
		this.add_action_entries([
			{ name: 'open', activate: () => void this.#chooseFile() },
			{ name: 'paste', activate: () => void this.#paste() },
			{ name: 'save', activate: () => void this.#save() },
			{ name: 'save-as', activate: () => void this.#saveAs() },
			{ name: 'copy', activate: () => this.#copy() },
			{ name: 'undo', activate: () => this.#image?.editor.undo() },
			{ name: 'redo', activate: () => this.#image?.editor.redo() },
			{ name: 'delete-box', activate: () => this.#image?.editor.deleteSelected() },
			{ name: 'zoom-in', activate: () => this.#canvas.zoomIn() },
			{ name: 'zoom-out', activate: () => this.#canvas.zoomOut() },
			{ name: 'zoom-fit', activate: () => this.#canvas.zoomToFit() },
			{ name: 'zoom-original', activate: () => this.#canvas.zoomToOriginal() },
			{ name: 'shortcuts', activate: () => createShortcutsDialog().present(this) },
			{ name: 'about', activate: () => createAboutDialog().present(this) },
		]);
	}

	#setActionEnabled(name: string, isEnabled: boolean): void {
		const action = this.lookup_action(name);
		if (action instanceof Gio.SimpleAction) {
			action.enabled = isEnabled;
		}
	}
	// #endregion

	static {
		GObject.registerClass({ GTypeName: 'FigleafMainWindow' }, this);
	}
}
