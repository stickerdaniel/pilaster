import * as Schema from 'effect/Schema';
import { Pulse, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { StrictQuery } from './strict.ts';

export const pulseOf = <Session extends Right, Person extends Actor>({
	session
}: Setup<Session, Person>) =>
	StrictQuery(
		'PilasterPulse',
		{
			middleware: [session] as readonly [Session],
			input: { desk: Schema.NullOr(Schema.String) },
			success: Pulse
		},
		{
			description:
				'Your own runs on many records, and your pins and saved views. Send null as desk to read them, or the revision that you read last to get them only when they changed.'
		}
	);

type Query<Session extends Right> = ReturnType<typeof pulseOf<Session, Actor>>;
export interface PulseQuery<Session extends Right> extends Query<Session> {
	readonly queryName: 'PilasterPulse';
}
