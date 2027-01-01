import * as Schema from 'effect/Schema';
import type { AnyResource, Listing } from '#repo/core/internal';

export interface AskedExport {
	readonly person: string;
	readonly columns: readonly string[];
	readonly listing: Listing<AnyResource>;
	readonly total: number | null;
}
export const AskedExport = Schema.Json as unknown as Schema.Codec<AskedExport, unknown>;

export type ExportStands =
	| { readonly _tag: 'Working' | 'Saved' | 'Canceled' }
	| {
			readonly _tag: 'Stopped';
			readonly why: 'right' | 'field' | 'lens' | 'filling' | 'most' | 'unanswered' | 'unmade';
			readonly field?: string | undefined;
	  };

export interface ExportStep {
	readonly done: number;
	readonly stands: ExportStands;
}

export interface StartedExport extends AskedExport {
	readonly resource: string;
	readonly runs: boolean;
}
export const StartedExport = Schema.Json as unknown as Schema.Codec<StartedExport | null, unknown>;

export interface Exporting extends StartedExport, ExportStep {}

export const MOST_EXPORTED = 100_000;

export const exportClosed = (isRunning: boolean, total = 0) =>
	isRunning
		? 'Another export is running.'
		: total > MOST_EXPORTED
			? 'An export has at most 100,000 rows.'
			: undefined;
