import type { RecordSchema } from '#repo/core/internal';

type IsDeciding<Value> = [Value] extends [never]
	? false
	: [Value] extends [boolean]
		? true
		: [Value] extends [string]
			? string extends Value
				? false
				: true
			: false;

type DecidingIn<S extends RecordSchema> = {
	[F in keyof S['fields'] & keyof S['Type'] & string]: IsDeciding<
		Exclude<S['Type'][F], null>
	> extends true
		? F
		: never;
}[keyof S['fields'] & keyof S['Type'] & string];

export type WhenOn<S extends RecordSchema> = {
	readonly [F in Exclude<keyof S['fields'] & keyof S['Type'] & string, 'id'>]?: {
		readonly while: {
			readonly [D in Exclude<DecidingIn<S>, F>]?: ReadonlyArray<S['Type'][D & keyof S['Type']]>;
		};
		readonly needed?: true;
	};
};
