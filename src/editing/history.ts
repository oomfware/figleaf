/** Sequence of immutable states that can be stepped through. */
export class History<T> {
	readonly #isSame: (a: T, b: T) => boolean;
	#current: T;
	#past: T[] = [];
	#future: T[] = [];
	#mergeKey: string | null = null;

	/**
	 * Start with a single state.
	 *
	 * @param initial state that can't be undone
	 * @param isSame whether there is no difference between two states
	 */
	constructor(initial: T, isSame: (a: T, b: T) => boolean) {
		this.#current = initial;
		this.#isSame = isSame;
	}

	/** State to show. */
	get current(): T {
		return this.#current;
	}

	/** Whether there is an earlier state. */
	get canUndo(): boolean {
		return this.#past.length > 0;
	}

	/** Whether there is an undone state. */
	get canRedo(): boolean {
		return this.#future.length > 0;
	}

	/**
	 * Add a state after the current one, dropping undone states. Does nothing if it is the same.
	 *
	 * @param state new state
	 * @param mergeKey successive states with the same key are undone together, null to never do that
	 * @returns whether the state is different from the current one
	 */
	push(state: T, mergeKey: string | null): boolean {
		if (this.#isSame(state, this.#current)) {
			return false;
		}
		const isMerged = mergeKey !== null && mergeKey === this.#mergeKey;
		const previous = this.#past.at(-1);
		this.#future = [];
		if (isMerged && previous !== undefined && this.#isSame(state, previous)) {
			// the merged changes cancelled each other out, which leaves nothing to undo
			this.#past.pop();
			this.#current = previous;
			this.#mergeKey = null;
			return true;
		}
		if (!isMerged) {
			this.#past.push(this.#current);
		}
		this.#current = state;
		this.#mergeKey = mergeKey;
		return true;
	}

	/** Keep the current state from being merged with the next one. */
	stopMerging(): void {
		this.#mergeKey = null;
	}

	/** Go back to the previous state, if there is one. */
	undo(): void {
		const previous = this.#past.pop();
		if (previous !== undefined) {
			this.#future.push(this.#current);
			this.#current = previous;
			this.#mergeKey = null;
		}
	}

	/** Go forward to the state that was last undone, if there is one. */
	redo(): void {
		const next = this.#future.pop();
		if (next !== undefined) {
			this.#past.push(this.#current);
			this.#current = next;
			this.#mergeKey = null;
		}
	}
}
