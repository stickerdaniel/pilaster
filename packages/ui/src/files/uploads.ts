import * as Schema from 'effect/Schema';
import type { AnyResource } from '#repo/core/internal';
import type { Values } from '../pages/kit.ts';
import type { Asks, Attempt } from '../resource/resource-queries.ts';

export type AsksSource = Asks<AnyResource, 'Holds'>;

export type UploadState =
	| { readonly _tag: 'Waiting' }
	| {
			readonly _tag: 'Sending';
			readonly sent: number;
			readonly secondsLeft: number | undefined;
	  }
	| { readonly _tag: 'Failed'; readonly sent: number; readonly reason: string }
	| { readonly _tag: 'There'; readonly key: string };

export interface Started {
	readonly id: string;
	readonly file: File;
	readonly path: string;
	readonly instead: string;
}

export interface Upload extends Started {
	readonly turn: number;
	readonly state: UploadState;
}
export type Uploads = Readonly<Record<string, Upload>>;

export interface FormUploads {
	readonly uploads: Uploads;
	readonly made: { readonly id: string; readonly sent: Values | null } | null;
	readonly creating: {
		readonly action: string;
		readonly typed: Values;
		readonly attempt: Attempt | null;
		readonly form: string;
	} | null;
}
export const NO_UPLOADS: FormUploads = { uploads: {}, made: null, creating: null };

const asGiven = <A>() =>
	Schema.declare((value: unknown): value is A => value === undefined || typeof value === 'object');
export const UploadState = asGiven<UploadState>();
export const Uploads = asGiven<Uploads>();
export const FormUploads = asGiven<FormUploads>();
export const MayStart = asGiven<Started | undefined>();
