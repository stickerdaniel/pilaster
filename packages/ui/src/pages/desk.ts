import type { IconData } from '#repo/components/internal';
import type { currentOf } from './current.ts';
import type { Entry, Kit } from './kit.ts';
import type { LateRecord } from './late-record.ts';
import type { listPageOf } from './list-page.ts';

export interface Pages extends ReturnType<typeof listPageOf>, LateRecord {
	readonly kit: Kit;
	readonly Current: ReturnType<typeof currentOf>;
	readonly comeNear: (sight?: { readonly hasRecord: boolean }) => Promise<void>;
}

export interface Desk {
	readonly entry: Entry;
	readonly icon: IconData | undefined;
	readonly pages: (lens?: string) => Pages;
}
