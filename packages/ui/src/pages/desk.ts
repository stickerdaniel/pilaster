import type { IconData } from '#repo/components/internal';
import type { currentOf } from './current.ts';
import type { Entry, Kit } from './kit.ts';
import type { listPageOf } from './list-page.ts';
import type { recordFormOf } from './record-form.ts';
import type { recordPageOf } from './record-page.ts';

export interface Pages extends ReturnType<typeof listPageOf> {
	readonly kit: Kit;
	readonly Current: ReturnType<typeof currentOf>;
	readonly RecordPage: ReturnType<typeof recordPageOf>;
	readonly Form: ReturnType<typeof recordFormOf>;
}

export interface Desk {
	readonly entry: Entry;
	readonly icon: IconData | undefined;
	readonly pages: () => Pages;
}
