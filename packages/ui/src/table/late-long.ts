import * as Schema from 'effect/Schema';
import { ALL_ROWS } from '#repo/core/internal';
import type * as LongTable from './long-table.ts';
import type { InView, Stretch } from './stretch.ts';

let late: typeof LongTable | undefined;

export const lateLong = () => late;

export const loadLong = async () => {
	late ??= await import('./long-table.ts').catch(() => undefined);
};

export interface Long extends Stretch<LongTable.Row> {
	readonly under: string;
}

export const KeptLong = Schema.Unknown as unknown as Schema.Codec<Long | null, unknown>;
export const Seen = Schema.Unknown as unknown as Schema.Codec<InView | null, unknown>;

export type Offered = 'offered' | 'over' | false;

export const sizeItems = (sizes: readonly number[], all: Offered = false) => {
	const items = sizes.map((size) => ({ value: `${size}`, label: `${size}`, disabled: false }));
	const disabled = all === 'over';
	const label = disabled ? `All, up to ${ALL_ROWS.toLocaleString('en')}` : 'All';
	return all ? [...items, { value: `${ALL_ROWS}`, label, disabled }] : items;
};
