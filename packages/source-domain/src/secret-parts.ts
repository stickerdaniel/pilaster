import * as Domain from '@alchemy.run/domain';
import * as Schema from 'effect/Schema';
import {
	secretsIn,
	withArticle,
	wordsOf,
	type RecordSchema,
	type Right
} from '#repo/core/internal';
import { ServerOnly } from './attaching.ts';
import { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
import { eventOf } from './generated.ts';
import { FieldUnseen, RecordMissing, SecretClosed } from './refusals.ts';
import { StrictQuery } from './strict.ts';

export const secretPartsOf = <const N extends string, V extends Right>(
	name: N,
	{ fields }: RecordSchema,
	reveals: V | undefined
) => {
	const SecretShown = eventOf(`${name}SecretShown` as `${N}SecretShown`, {
		id: Schema.String,
		field: Schema.String,
		by: Actor
	});
	const field = Schema.Literals(secretsIn(fields));
	const ShowSecret = Object.assign(
		Domain.Command(
			`Show${name}Secret` as `Show${N}Secret`,
			{
				middleware: [ServerOnly] as const,
				input: { id: Schema.String, field },
				events: [SecretShown],
				rejects: [RecordMissing, FieldUnseen]
			},
			{
				description: FOR_TOOLS
					? 'The server sends this to itself, and refuses it from everybody else.'
					: ''
			}
		),
		{ servesPanel: true as const }
	);
	return { SecretShown, ShowSecret, reveals: reveals as V };
};
export type SecretPartsOf<N extends string, V extends Right> = ReturnType<
	typeof secretPartsOf<N, V>
>;
export type SecretParts = SecretPartsOf<string, Right>;

export const revealingOf = <
	const N extends string,
	Session extends Right,
	R extends Right,
	V extends Right
>(
	name: N,
	{ fields }: RecordSchema,
	{
		session,
		reads,
		reveals
	}: { readonly session: Session; readonly reads: R; readonly reveals: V },
	log: Domain.View.Any
) =>
	StrictQuery(
		`${name}Secret` as `${N}Secret`,
		{
			middleware: [...new Set<Right>([session, reads, reveals])] as unknown as readonly [
				Session,
				R,
				V
			],
			input: { id: Schema.String, field: Schema.Literals(secretsIn(fields)) },
			success: Schema.NullOr(Schema.RedactedFromValue(Schema.String)),
			rejects: [RecordMissing, FieldUnseen, SecretClosed] as const,
			waitsFor: [log] as const
		},
		{
			description: FOR_TOOLS
				? `The text of a secret of ${withArticle(wordsOf(name).toLowerCase())}, or null when it is empty. The history will name the person who asked, and the field.`
				: ''
		}
	);
export type RevealingOf<
	N extends string,
	Session extends Right,
	R extends Right,
	V extends Right
> = ReturnType<typeof revealingOf<N, Session, R, V>>;
export type Revealing = RevealingOf<string, Right, Right, Right>;
