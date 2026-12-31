import { SimpleEventEmitter } from '@mary-ext/simple-event-emitter';

import {
	type Box,
	type BoxStyle,
	dragBox,
	type Grip,
	moveBox,
	type Point,
	type Rect,
	type Size,
} from './box.ts';
import { History } from './history.ts';

/** Everything that is done to an image. */
export interface Edits {
	/** areas to hide */
	boxes: readonly Box[];
	/** blur radius and size of pixelated blocks in image pixels, shared by all boxes */
	strength: number;
}

const isSameBox = (a: Box, b: Box): boolean => {
	return (
		a.id === b.id &&
		a.style === b.style &&
		a.x === b.x &&
		a.y === b.y &&
		a.width === b.width &&
		a.height === b.height
	);
};

const isSameEdits = (a: Edits, b: Edits): boolean => {
	return (
		a.strength === b.strength &&
		a.boxes.length === b.boxes.length &&
		a.boxes.every((box, index) => isSameBox(box, b.boxes[index]))
	);
};

/** Edits to one image, along with their history and the selection. */
export class Editor {
	/** size of the image being edited */
	readonly size: Size;
	readonly #history: History<Edits>;
	readonly #listeners = new SimpleEventEmitter<[]>();
	#savedEdits: Edits;
	#preview: Edits | null = null;
	#selectedId: number | null = null;
	#newBoxStyle: BoxStyle;
	#nextId = 1;

	/**
	 * Start without any boxes.
	 *
	 * @param size size of the image
	 * @param strength initial strength of blurring and pixelation
	 * @param newBoxStyle initial style for new boxes
	 */
	constructor(size: Size, strength: number, newBoxStyle: BoxStyle) {
		this.size = size;
		this.#history = new History<Edits>({ boxes: [], strength }, isSameEdits);
		this.#savedEdits = this.#history.current;
		this.#newBoxStyle = newBoxStyle;
	}

	/** Edits to show, including those of an unfinished drag. */
	get edits(): Edits {
		return this.#preview ?? this.#history.current;
	}

	/** Box that is selected. */
	get selected(): Box | null {
		return this.edits.boxes.find((box) => box.id === this.#selectedId) ?? null;
	}

	/** Style of the selected box, or the one new boxes will have if there is none. */
	get style(): BoxStyle {
		return this.selected?.style ?? this.#newBoxStyle;
	}

	/** Whether the strength makes a difference to any box, or to new ones. */
	get usesStrength(): boolean {
		return this.style !== 'solid' || this.edits.boxes.some((box) => box.style !== 'solid');
	}

	/** Whether there is a change to undo. */
	get canUndo(): boolean {
		return this.#history.canUndo;
	}

	/** Whether there is an undone change. */
	get canRedo(): boolean {
		return this.#history.canRedo;
	}

	/** Whether there are changes that were not saved or copied. */
	get isModified(): boolean {
		return this.#history.current !== this.#savedEdits;
	}

	/**
	 * Get notified about changes to the edits, history, or selection.
	 *
	 * @param listener called after every change
	 */
	subscribe(listener: () => void): void {
		this.#listeners.subscribe(listener);
	}

	/**
	 * Select a box.
	 *
	 * @param id identifier of the box, or null to select nothing
	 */
	select(id: number | null): void {
		if (id !== this.#selectedId) {
			this.#selectedId = id;
			this.#notify();
		}
	}

	// #region dragging
	/**
	 * Show a new box without adding it yet.
	 *
	 * @param rect area of the box
	 */
	previewNewBox(rect: Rect): void {
		const { boxes, strength } = this.#history.current;
		const { x, y, width, height } = rect;
		const box: Box = { id: this.#nextId, style: this.#newBoxStyle, x, y, width, height };

		this.#selectedId = box.id;
		this.#setPreview({ boxes: [...boxes, box], strength });
	}

	/**
	 * Show the selected box being dragged without changing it yet.
	 *
	 * @param grip part of the box being dragged
	 * @param offset distance from where the drag started
	 */
	previewDrag(grip: Grip, offset: Point): void {
		const { current } = this.#history;

		this.#setPreview(this.#withSelected(current, (box) => dragBox(box, grip, offset, this.size)));
	}

	/** Keep what is being previewed as one change. */
	commitPreview(): void {
		const preview = this.#preview;
		this.#preview = null;

		if (preview !== null) {
			this.#nextId += 1;
			this.#push(preview, null);
		}
	}

	/** Go back to how things were before previewing. */
	cancelPreview(): void {
		if (this.#preview !== null) {
			this.#preview = null;
			this.#notify();
		}
	}
	// #endregion

	// #region changes
	/**
	 * Move the selected box. Successive moves are undone together.
	 *
	 * @param offset how far to move it
	 */
	nudgeSelected(offset: Point): void {
		const moved = this.#withSelected(this.#history.current, (box) => moveBox(box, offset, this.size));

		this.#push(moved, `nudge:${this.#selectedId}`);
	}

	/** Remove the selected box. */
	deleteSelected(): void {
		const { boxes, strength } = this.#history.current;

		this.#push({ boxes: boxes.filter((box) => box.id !== this.#selectedId), strength }, null);
	}

	/**
	 * Set the style of the selected box, if there is one, and of new boxes.
	 *
	 * @param style style to use
	 */
	setStyle(style: BoxStyle): void {
		this.#newBoxStyle = style;

		if (this.selected === null) {
			this.#notify();
			return;
		}

		this.#push(
			this.#withSelected(this.#history.current, (box) => ({ ...box, style })),
			null,
		);
	}

	/**
	 * Set the strength of blurring and pixelation. Successive changes are undone together.
	 *
	 * @param strength strength in image pixels
	 */
	setStrength(strength: number): void {
		this.#push({ ...this.#history.current, strength }, 'strength');
	}

	/** Undo the last change. */
	undo(): void {
		this.#preview = null;
		this.#history.undo();
		this.#notify();
	}

	/** Redo the change that was last undone. */
	redo(): void {
		this.#preview = null;
		this.#history.redo();
		this.#notify();
	}

	/**
	 * Remember which edits were saved.
	 *
	 * @param edits edits that were part of the saved image
	 */
	markSaved(edits: Edits): void {
		this.#savedEdits = edits;
		// undoing later changes has to lead back to what was saved
		this.#history.stopMerging();
	}
	// #endregion

	#withSelected(edits: Edits, change: (box: Box) => Box): Edits {
		return { ...edits, boxes: edits.boxes.map((box) => (box.id === this.#selectedId ? change(box) : box)) };
	}

	#setPreview(edits: Edits): void {
		// the pointer often moves by less than a pixel of the image
		if (!isSameEdits(edits, this.edits)) {
			this.#preview = edits;
			this.#notify();
		}
	}

	#push(edits: Edits, mergeKey: string | null): void {
		if (this.#history.push(edits, mergeKey)) {
			this.#preview = null;
			this.#notify();
		}
	}

	#notify(): void {
		this.#listeners.emit();
	}
}
