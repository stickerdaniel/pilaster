import * as Schema from 'effect/Schema';
import { Pulse, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { Here } from './here.ts';
import { StrictQuery } from './strict.ts';

export const pulseOf = <Session extends Right, Person extends Actor>({
	session
}: Setup<Session, Person>) =>
	StrictQuery(
		'PilasterPulse',
		{
			middleware: [session] as readonly [Session],
			input: {
				desk: Schema.NullOr(Schema.String),
				team: Schema.optionalKey(Schema.NullOr(Schema.String)),
				here: Schema.optionalKey(Here)
			},
			success: Pulse
		},
		{
			description:
				'Your own runs on many records, and your pins and saved views. Send null as desk to read them, or the revision that you read last to get them only when they changed. Send team in the same way for the views that others share with you. Leave here out, because only the page of a record sends it.'
		}
	);

type Query<Session extends Right> = ReturnType<typeof pulseOf<Session, Actor>>;
export interface PulseQuery<Session extends Right> extends Query<Session> {
	readonly queryName: 'PilasterPulse';
}
