import { describe, expect, it } from 'vitest';

import { Editor } from './editor.ts';

const createEditor = (): Editor => new Editor({ width: 100, height: 100 }, 20, 'blur');

const addBox = (editor: Editor): void => {
	editor.previewNewBox({ x: 10, y: 10, width: 20, height: 20 });
	editor.commitPreview();
};

describe('Editor', () => {
	it('undoes and redoes a whole drag at once', () => {
		const editor = createEditor();
		addBox(editor);
		editor.previewDrag('move', { x: 5, y: 0 });
		editor.previewDrag('move', { x: 9, y: 0 });
		editor.commitPreview();
		expect(editor.selected?.x).toBe(19);

		editor.undo();
		expect(editor.selected?.x).toBe(10);
		editor.redo();
		expect(editor.selected?.x).toBe(19);
		editor.undo();
		editor.undo();
		expect(editor.edits.boxes).toEqual([]);
		expect(editor.canUndo).toBe(false);
	});

	it('leaves no trace of a cancelled drag', () => {
		const editor = createEditor();
		editor.previewNewBox({ x: 0, y: 0, width: 5, height: 5 });
		editor.cancelPreview();
		expect(editor.edits.boxes).toEqual([]);
		expect(editor.selected).toBeNull();
		expect(editor.canUndo).toBe(false);
	});

	it('ignores drags that end where they started', () => {
		const editor = createEditor();
		addBox(editor);
		editor.markSaved(editor.edits);
		editor.previewDrag('move', { x: 0, y: 0 });
		editor.commitPreview();
		expect(editor.isModified).toBe(false);
	});

	it('undoes successive strength changes together', () => {
		const editor = createEditor();
		addBox(editor);
		editor.setStrength(30);
		editor.setStrength(40);
		editor.undo();
		expect(editor.edits.strength).toBe(20);
		expect(editor.edits.boxes).toHaveLength(1);
	});

	it('has nothing to undo after going back to the same strength', () => {
		const editor = createEditor();
		editor.setStrength(30);
		editor.setStrength(20);
		expect(editor.canUndo).toBe(false);
		expect(editor.isModified).toBe(false);
		editor.setStrength(40);
		editor.undo();
		expect(editor.edits.strength).toBe(20);
	});

	it('can undo back to what was saved', () => {
		const editor = createEditor();
		editor.setStrength(30);
		editor.markSaved(editor.edits);
		editor.setStrength(40);
		editor.undo();
		expect(editor.edits.strength).toBe(30);
		expect(editor.isModified).toBe(false);
	});

	it('only notifies about actual changes', () => {
		const editor = createEditor();
		addBox(editor);
		let count = 0;
		editor.subscribe(() => {
			count += 1;
		});
		editor.previewDrag('move', { x: 0.2, y: 0 });
		editor.commitPreview();
		editor.select(editor.selected?.id ?? null);
		editor.setStyle('blur');
		editor.setStrength(20);
		expect(count).toBe(0);
		editor.previewDrag('move', { x: 5, y: 0 });
		editor.previewDrag('move', { x: 5.2, y: 0 });
		expect(count).toBe(1);
	});

	it('uses the strength unless everything is solid', () => {
		const editor = createEditor();
		addBox(editor);
		editor.select(null);
		editor.setStyle('solid');
		expect(editor.usesStrength).toBe(true);
		editor.undo();
		expect(editor.usesStrength).toBe(false);
	});

	it('gives every box its own identifier', () => {
		const editor = createEditor();
		addBox(editor);
		editor.undo();
		addBox(editor);
		addBox(editor);
		const ids = editor.edits.boxes.map((box) => box.id);
		expect(new Set(ids).size).toBe(2);
	});

	it('changes the style of the selected box and later ones', () => {
		const editor = createEditor();
		addBox(editor);
		editor.setStyle('solid');
		editor.select(null);
		addBox(editor);
		expect(editor.edits.boxes.map((box) => box.style)).toEqual(['solid', 'solid']);
	});

	it('is modified until the current edits are saved', () => {
		const editor = createEditor();
		addBox(editor);
		expect(editor.isModified).toBe(true);
		editor.markSaved(editor.edits);
		expect(editor.isModified).toBe(false);
		editor.deleteSelected();
		expect(editor.isModified).toBe(true);
		editor.undo();
		expect(editor.isModified).toBe(false);
	});
});
