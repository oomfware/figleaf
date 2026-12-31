import GLib from 'gi://GLib';

/**
 * Get the message of anything that was thrown.
 *
 * @param error caught value
 * @returns message without the error's type
 */
export const getErrorMessage = (error: unknown): string => {
	// GLib errors are not instances of `Error`
	return error instanceof Error || error instanceof GLib.Error ? error.message : String(error);
};
