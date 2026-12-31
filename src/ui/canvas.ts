import { SimpleEventEmitter } from '@mary-ext/simple-event-emitter';

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import type GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';

import {
	type Box,
	containsRect,
	findGrip,
	type Grip,
	type Point,
	type Rect,
	rectBetween,
	type Size,
} from '../editing/box.ts';
import type { Editor } from '../editing/editor.ts';
import {
	createSurface,
	flatten,
	getStyleArea,
	inPaintOrder,
	type Surface,
	type SurfaceStyle,
} from '../imaging/render.ts';
import { toTexture } from '../imaging/texture.ts';

import { MAX_SCALE, panBy, placeImage, toImage, toScreen, type View, type Zoom, zoomAround } from './view.ts';

const GRIP_TOLERANCE = 10;
const HANDLE_SIZE = 12;
// shorter drags are taken as clicks
const MIN_DRAG = 4;

const ZOOM_STEP = 1.25;
// distance on a touchpad that zooms as much as one step of a mouse wheel
const ZOOM_DISTANCE = 40;
const WHEEL_DISTANCE = 64;
// at smaller scales, pixels would come out in noticeably different sizes
const MIN_PIXEL_SCALE = 3;

const CURSORS: Readonly<Record<Grip, string>> = {
	move: 'move',
	n: 'ns-resize',
	s: 'ns-resize',
	w: 'ew-resize',
	e: 'ew-resize',
	nw: 'nwse-resize',
	se: 'nwse-resize',
	ne: 'nesw-resize',
	sw: 'nesw-resize',
};

const ARROW_KEYS = new Map<number, Point>([
	[Gdk.KEY_Left, { x: -1, y: 0 }],
	[Gdk.KEY_Right, { x: 1, y: 0 }],
	[Gdk.KEY_Up, { x: 0, y: -1 }],
	[Gdk.KEY_Down, { x: 0, y: 1 }],
]);

const parseColor = (value: string): Gdk.RGBA => {
	const color = new Gdk.RGBA();
	color.parse(value);
	return color;
};

const BLACK = parseColor('#000');
const WHITE = parseColor('#fff');
const BACKDROP_RGB = 0xc0c0c0;
const BACKDROP = parseColor(`#${BACKDROP_RGB.toString(16)}`);
const HOVER_OPACITY = 0.5;

const toGraphene = ({ x, y, width, height }: Rect): Graphene.Rect =>
	new Graphene.Rect().init(x, y, width, height);

const expand = ({ x, y, width, height }: Rect, amount: number): Rect => ({
	x: x - amount,
	y: y - amount,
	width: width + amount * 2,
	height: height + amount * 2,
});

const appendOutline = (snapshot: Gtk.Snapshot, rect: Rect, thickness: number, color: Gdk.RGBA): void => {
	const outline = new Gsk.RoundedRect().init_from_rect(toGraphene(rect), 0);
	snapshot.append_border(outline, [thickness, thickness, thickness, thickness], [color, color, color, color]);
};

const appendCircle = (snapshot: Gtk.Snapshot, rect: Rect, color: Gdk.RGBA): void => {
	const bounds = toGraphene(rect);
	snapshot.push_rounded_clip(new Gsk.RoundedRect().init_from_rect(bounds, rect.width / 2));
	snapshot.append_color(color, bounds);
	snapshot.pop();
};

type DragAction = { type: 'create' } | { type: 'change'; grip: Grip };

interface Drag {
	/** what is done by dragging */
	action: DragAction;
	/** where it started on screen */
	origin: Point;
	/** where it started in the image, which stays the same when the view changes */
	start: Point;
	/** how far the pointer has moved on screen, or null if it's still a click */
	offset: Point | null;
}

interface Content {
	/** edits to show and change */
	editor: Editor;
	/** original image */
	image: GdkPixbuf.Pixbuf;
	/** the same image, for drawing */
	texture: Gdk.Texture;
}

interface CachedSurface extends Omit<Surface, 'pixels'> {
	/** strength it was created with */
	strength: number;
	/** part of the image it can be shown in */
	area: Rect;
	/** shrunk pixels on the backdrop */
	texture: Gdk.Texture;
}

/** Shows an image with its boxes, which can be drawn, moved, and resized. */
export class Canvas extends Gtk.Widget {
	#content: Content | null = null;
	readonly #listeners = new SimpleEventEmitter<[]>();
	readonly #surfaces = new Map<SurfaceStyle, CachedSurface>();
	#drag: Drag | null = null;
	#zoom: Zoom | null = null;
	#pointer: Point | null = null;
	#hoveredId: number | null = null;
	#isHandHeld = false;
	#isNotifying = false;
	/** how far the image was moved by the current drag, or null if it isn't being moved */
	#panned: Point | null = null;

	constructor() {
		super({ focusable: true, hexpand: true, vexpand: true, overflow: Gtk.Overflow.HIDDEN });
		this.update_property([Gtk.AccessibleProperty.LABEL], ['Image']);
		this.#addPointerControllers();
		this.#addZoomControllers();
		this.#addKeyController();
	}

	/**
	 * Show another image.
	 *
	 * @param image original image
	 * @param editor edits to show and change
	 */
	setImage(image: GdkPixbuf.Pixbuf, editor: Editor): void {
		this.#content = { editor, image, texture: toTexture(image) };
		this.#surfaces.clear();
		this.#drag = null;
		this.#zoom = null;
		editor.subscribe(() => this.queue_draw());
		this.queue_draw();
		this.#notify();
	}

	/**
	 * Get notified when the scale or its limits may have changed.
	 *
	 * @param listener called after every change
	 */
	subscribe(listener: () => void): void {
		this.#listeners.subscribe(listener);
	}

	#notify(): void {
		this.#listeners.emit();
	}

	// #region coordinates
	#getViewport(): Size {
		return { width: this.get_width(), height: this.get_height() };
	}

	#getView(): View {
		if (this.#content === null) {
			return { x: 0, y: 0, scale: 1 };
		}
		const { x, y, scale } = placeImage(this.#content.editor.size, this.#getViewport(), this.#zoom);
		return { x: Math.round(x), y: Math.round(y), scale };
	}

	#findBox(point: Point): { box: Box; grip: Grip } | null {
		if (this.#content === null) {
			return null;
		}
		const view = this.#getView();
		// the selected box shows handles, so it goes before those that cover it
		const { edits, selected } = this.#content.editor;
		const boxes = edits.boxes.toReversed();
		for (const box of selected === null ? boxes : [selected, ...boxes]) {
			const grip = findGrip(toScreen(view, box), point, GRIP_TOLERANCE);
			if (grip !== null) {
				return { box, grip };
			}
		}
		return null;
	}
	// #endregion

	// #region zooming
	/** Size of an image pixel on screen. */
	get scale(): number {
		return this.#getView().scale;
	}

	/** Whether the image can be shown any larger. */
	get canZoomIn(): boolean {
		return this.scale < MAX_SCALE;
	}

	/** Whether the image can be shown any smaller. */
	get canZoomOut(): boolean {
		if (this.#content === null) {
			return false;
		}
		// zooming in has no effect anymore once the window is large enough
		return this.scale > placeImage(this.#content.editor.size, this.#getViewport(), null).scale;
	}

	/**
	 * Fits the image to the new size.
	 *
	 * @param width new width
	 * @param height new height
	 * @param baseline new baseline
	 */
	vfunc_size_allocate(width: number, height: number, baseline: number): void {
		super.vfunc_size_allocate(width, height, baseline);
		if (this.#isNotifying) {
			return;
		}
		this.#isNotifying = true;
		// other widgets can't be changed in the middle of the layout
		GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
			this.#isNotifying = false;
			this.#notify();
			return GLib.SOURCE_REMOVE;
		});
	}

	/** Zoom in by one step. */
	zoomIn(): void {
		this.#zoomTo(this.scale * ZOOM_STEP, this.#getFocus());
	}

	/** Zoom out by one step. */
	zoomOut(): void {
		this.#zoomTo(this.scale / ZOOM_STEP, this.#getFocus());
	}

	/** Show the image in its actual size. */
	zoomToOriginal(): void {
		this.#zoomTo(1, this.#getFocus());
	}

	/** Show all of the image. */
	zoomToFit(): void {
		this.#setZoom(null);
	}

	// the selected box is likely what needs a closer look
	#getFocus(): Point {
		const { width, height } = this.#getViewport();
		const selected = this.#content?.editor.selected;
		if (selected) {
			const rect = toScreen(this.#getView(), selected);
			const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
			if (center.x >= 0 && center.x <= width && center.y >= 0 && center.y <= height) {
				return center;
			}
		}
		return { x: width / 2, y: height / 2 };
	}

	#zoomTo(scale: number, anchor: Point): void {
		if (this.#content !== null) {
			const { size } = this.#content.editor;
			this.#setZoom(zoomAround(size, this.#getViewport(), this.#zoom, scale, anchor));
		}
	}

	#pan(offset: Point): void {
		if (this.#content !== null) {
			this.#setZoom(panBy(this.#content.editor.size, this.#getViewport(), this.#zoom, offset));
		}
	}

	#setZoom(zoom: Zoom | null): void {
		const previous = this.#getView();
		this.#zoom = zoom;
		const { x, y, scale } = this.#getView();
		if (x === previous.x && y === previous.y && scale === previous.scale) {
			return;
		}
		// what is being dragged stays under the pointer
		this.#applyDrag();
		this.#updateHover();
		this.queue_draw();
		if (scale !== previous.scale) {
			this.#notify();
		}
	}

	#addZoomControllers(): void {
		const scroll = new Gtk.EventControllerScroll({ flags: Gtk.EventControllerScrollFlags.BOTH_AXES });
		scroll.connect('scroll', (_scroll, x, y) => {
			const isWheel = scroll.get_unit() === Gdk.ScrollUnit.WHEEL;
			const modifiers = scroll.get_current_event_state();
			if (modifiers & Gdk.ModifierType.CONTROL_MASK) {
				const steps = isWheel ? y : y / ZOOM_DISTANCE;
				this.#zoomTo(this.scale * ZOOM_STEP ** -steps, this.#pointer ?? this.#getFocus());
			} else {
				const distance = isWheel ? WHEEL_DISTANCE : 1;
				const isSideways = isWheel && (modifiers & Gdk.ModifierType.SHIFT_MASK) !== 0;
				const [offsetX, offsetY] = isSideways ? [y, x] : [x, y];
				this.#pan({ x: -offsetX * distance, y: -offsetY * distance });
			}
			return Gdk.EVENT_STOP;
		});
		this.add_controller(scroll);

		let initialScale = 1;
		const pinch = new Gtk.GestureZoom();
		pinch.connect('begin', () => {
			this.#cancelDrag();
			initialScale = this.scale;
		});
		pinch.connect('scale-changed', (_pinch, scale) => {
			const [hasCenter, x, y] = pinch.get_bounding_box_center();
			this.#zoomTo(initialScale * scale, hasCenter ? { x, y } : this.#getFocus());
		});
		this.add_controller(pinch);

		const pan = new Gtk.GestureDrag({ button: Gdk.BUTTON_MIDDLE });
		pan.connect('drag-begin', () => this.#beginPan());
		pan.connect('drag-update', (_pan, x, y) => this.#updatePan({ x, y }));
		pan.connect('end', () => this.#endPan());
		this.add_controller(pan);
	}

	#beginPan(): void {
		this.#panned = { x: 0, y: 0 };
		this.#updateHover();
	}

	#updatePan(offset: Point): void {
		if (this.#panned !== null) {
			this.#pan({ x: offset.x - this.#panned.x, y: offset.y - this.#panned.y });
			this.#panned = offset;
		}
	}

	#endPan(): void {
		this.#panned = null;
		this.#updateHover();
	}

	#holdHand(isHeld: boolean): void {
		this.#isHandHeld = isHeld;
		this.#updateHover();
	}
	// #endregion

	// #region input
	#addPointerControllers(): void {
		const drag = new Gtk.GestureDrag({ button: Gdk.BUTTON_PRIMARY });
		drag.connect('drag-begin', (_drag, x, y) => {
			if (this.#isHandHeld) {
				this.#beginPan();
			} else {
				this.#beginDrag({ x, y });
			}
		});
		drag.connect('drag-update', (_drag, x, y) => {
			if (this.#panned !== null) {
				this.#updatePan({ x, y });
			} else if (this.#drag !== null && (this.#drag.offset !== null || Math.hypot(x, y) >= MIN_DRAG)) {
				this.#drag.offset = { x, y };
				this.#applyDrag();
			}
		});
		drag.connect('drag-end', () => this.#endDrag());
		drag.connect('cancel', () => this.#cancelDrag());
		drag.connect('end', () => this.#endPan());
		this.add_controller(drag);

		const motion = new Gtk.EventControllerMotion();
		motion.connect('enter', (_motion, x, y) => {
			this.#pointer = { x, y };
		});
		motion.connect('motion', (_motion, x, y) => {
			// takes the focus back from controls that were clicked, or they would react to the space key.
			// events without movement must not take it from someone using the keyboard
			if (!this.hasFocus && (this.#pointer?.x !== x || this.#pointer.y !== y)) {
				this.grab_focus();
			}
			this.#pointer = { x, y };
			this.#updateHover();
		});
		motion.connect('leave', () => {
			this.#pointer = null;
			this.#updateHover();
		});
		this.add_controller(motion);
	}

	#updateHover(): void {
		const isIdle = this.#drag === null && this.#panned === null && !this.#isHandHeld;
		const target = isIdle && this.#pointer !== null ? this.#findBox(this.#pointer) : null;
		if (this.#hoveredId !== (target?.box.id ?? null)) {
			this.#hoveredId = target?.box.id ?? null;
			this.queue_draw();
		}

		if (this.#panned !== null) {
			this.#setCursor('grabbing');
		} else if (this.#isHandHeld && this.#drag === null) {
			this.#setCursor('grab');
		} else if (target !== null) {
			this.#setCursor(CURSORS[target.grip]);
		} else if (isIdle) {
			this.#setCursor('crosshair');
		}
	}

	#setCursor(name: string): void {
		// GTK doesn't notice when it stays the same
		if (this.cursor?.name !== name) {
			this.set_cursor_from_name(name);
		}
	}

	#beginDrag(origin: Point): void {
		this.grab_focus();
		const target = this.#findBox(origin);
		this.#content?.editor.select(target?.box.id ?? null);
		this.#drag = {
			action: target === null ? { type: 'create' } : { type: 'change', grip: target.grip },
			origin,
			start: toImage(this.#getView(), origin),
			offset: null,
		};
	}

	#applyDrag(): void {
		if (this.#content === null || this.#drag === null || this.#drag.offset === null) {
			return;
		}
		const { editor } = this.#content;
		const { action, origin, start, offset } = this.#drag;
		const end = toImage(this.#getView(), { x: origin.x + offset.x, y: origin.y + offset.y });
		switch (action.type) {
			case 'create': {
				editor.previewNewBox(rectBetween(start, end, editor.size));
				break;
			}
			case 'change': {
				editor.previewDrag(action.grip, { x: end.x - start.x, y: end.y - start.y });
				break;
			}
		}
	}

	#endDrag(): void {
		if (this.#drag !== null) {
			this.#drag = null;
			this.#content?.editor.commitPreview();
		}
	}

	#cancelDrag(): void {
		if (this.#drag !== null) {
			this.#drag = null;
			this.#content?.editor.cancelPreview();
		}
	}

	#addKeyController(): void {
		const keys = new Gtk.EventControllerKey();
		keys.connect('key-pressed', (_keys, key, _code, modifiers) => {
			if (this.#content === null) {
				return Gdk.EVENT_PROPAGATE;
			}
			const { editor } = this.#content;
			if (key === Gdk.KEY_space) {
				this.#holdHand(true);
				return Gdk.EVENT_STOP;
			}
			if (key === Gdk.KEY_Escape) {
				if (this.#drag === null) {
					editor.select(null);
				} else {
					this.#cancelDrag();
				}
				return Gdk.EVENT_STOP;
			}
			const direction = ARROW_KEYS.get(key);
			if (direction === undefined || editor.selected === null || this.#drag !== null) {
				return Gdk.EVENT_PROPAGATE;
			}
			const distance = modifiers & Gdk.ModifierType.SHIFT_MASK ? 10 : 1;
			editor.nudgeSelected({ x: direction.x * distance, y: direction.y * distance });
			return Gdk.EVENT_STOP;
		});
		keys.connect('key-released', (_keys, key) => {
			if (key === Gdk.KEY_space) {
				this.#holdHand(false);
			}
		});
		this.add_controller(keys);

		// the key may be released elsewhere. an event controller would also report this while the closed window
		// is garbage collected, when no code can run
		this.connect('notify::has-focus', () => {
			if (!this.hasFocus) {
				this.#holdHand(false);
			}
		});
	}
	// #endregion

	// #region drawing
	/**
	 * Draws the image, its boxes, and the handles of the selected one.
	 *
	 * @param snapshot snapshot to draw to
	 */
	vfunc_snapshot(snapshot: Gtk.Snapshot): void {
		if (this.#content === null) {
			return;
		}
		const { editor, image, texture } = this.#content;
		const { boxes } = editor.edits;
		const view = this.#getView();
		const bounds = toGraphene(toScreen(view, { x: 0, y: 0, ...editor.size }));

		// distinct pixels show exactly where a box ends
		const hasDistinctPixels = view.scale >= MIN_PIXEL_SCALE;
		const filter = hasDistinctPixels ? Gsk.ScalingFilter.NEAREST : Gsk.ScalingFilter.TRILINEAR;
		if (image.hasAlpha) {
			snapshot.append_color(BACKDROP, bounds);
		}
		snapshot.append_scaled_texture(texture, filter, bounds);
		for (const box of inPaintOrder(boxes)) {
			const area = toGraphene(toScreen(view, box));
			if (box.style === 'solid') {
				snapshot.append_color(BLACK, area);
			} else {
				snapshot.push_clip(area);
				this.#appendSurface(snapshot, view, this.#getSurface(this.#content, box.style));
				snapshot.pop();
			}
		}

		const { selected } = editor;
		const hovered = boxes.find((box) => box.id === this.#hoveredId);
		if (hovered !== undefined && hovered.id !== selected?.id) {
			const color = Adw.StyleManager.get_default().get_accent_color_rgba();
			color.alpha = HOVER_OPACITY;
			appendOutline(snapshot, expand(toScreen(view, hovered), 1), 2, color);
		}
		if (selected !== null) {
			this.#appendSelection(snapshot, toScreen(view, selected));
		}
	}

	#appendSelection(snapshot: Gtk.Snapshot, rect: Rect): void {
		const accent = Adw.StyleManager.get_default().get_accent_color_rgba();
		appendOutline(snapshot, expand(rect, 2), 1, WHITE);
		appendOutline(snapshot, expand(rect, 1), 2, accent);
		for (const x of [0, 0.5, 1]) {
			for (const y of [0, 0.5, 1]) {
				if (x === 0.5 && y === 0.5) {
					continue;
				}
				const handle: Rect = {
					x: Math.round(rect.x + rect.width * x - HANDLE_SIZE / 2),
					y: Math.round(rect.y + rect.height * y - HANDLE_SIZE / 2),
					width: HANDLE_SIZE,
					height: HANDLE_SIZE,
				};
				appendCircle(snapshot, handle, accent);
				appendCircle(snapshot, expand(handle, -2), WHITE);
			}
		}
	}

	#appendSurface(snapshot: Gtk.Snapshot, view: View, surface: CachedSurface): void {
		const { texture, scaleX, scaleY, isSmooth } = surface;
		const width = texture.width * scaleX;
		const height = texture.height * scaleY;
		const filter = isSmooth ? Gsk.ScalingFilter.LINEAR : Gsk.ScalingFilter.NEAREST;
		snapshot.append_scaled_texture(
			texture,
			filter,
			toGraphene(toScreen(view, { x: 0, y: 0, width, height })),
		);
	}

	#getSurface({ editor, image }: Content, style: SurfaceStyle): CachedSurface {
		const { boxes, strength } = editor.edits;
		const needed = getStyleArea(boxes, style);
		const cached = this.#surfaces.get(style);
		const hasSameStrength = cached?.strength === strength;
		if (hasSameStrength && containsRect(cached.area, needed)) {
			return cached;
		}
		// changing the strength has to be quick, and so does moving boxes, which is likely to go on once the
		// first one leaves the area
		const area = hasSameStrength ? { x: 0, y: 0, ...editor.size } : needed;
		const { pixels, scaleX, scaleY, isSmooth } = createSurface(image, style, strength, area);
		// an image drawn over the backdrop twice would let it show through at the edges of boxes, which can
		// be between the pixels of the screen
		const texture = toTexture(flatten(pixels, BACKDROP_RGB));
		const created = { strength, area, texture, scaleX, scaleY, isSmooth };
		this.#surfaces.set(style, created);
		return created;
	}
	// #endregion

	static {
		GObject.registerClass({ GTypeName: 'FigleafCanvas' }, this);
	}
}
