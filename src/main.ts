import Gio from 'gi://Gio';

import { APP_ID } from './app-info.ts';
import { Application } from './ui/application.ts';

const application = new Application({
	applicationId: APP_ID,
	flags: Gio.ApplicationFlags.HANDLES_OPEN,
});

// a plain `run` would block the promise queue
await application.runAsync(['figleaf', ...ARGV]);
