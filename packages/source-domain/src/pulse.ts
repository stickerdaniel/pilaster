import * as Schema from 'effect/Schema';
import { Pulse, type Right } from '#repo/core/internal';
import type { Setup } from './aggregate.ts';
import type { Actor } from './flat.ts';
import { FOR_TOOLS } from './for-tools.ts';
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
				here: Schema.optionalKey(Here),
				notices: Schema.optionalKey(Schema.Literal(true)),
				waiting: Schema.optionalKey(Schema.Literal(true))
			},
			success: Pulse
		},
		{
			description: FOR_TOOLS
				? 'Who you are to the server now, your own runs on many records, your pins and saved views, and the number of your unread notices, which stops at 100. Send null as desk to read the pins and views, or the revision that you read last to get them only when they changed. Send team in the same way for the views that others share with you. Send notices as true to read the notices too. Send waiting as true to read how many records wait for you in each list and lens, which stops at 1000. Leave here out, because only the page of a record sends it.'
				: ''
		}
	);

type Query<Session extends Right> = ReturnType<typeof pulseOf<Session, Actor>>;
export interface PulseQuery<Session extends Right> extends Query<Session> {
	readonly queryName: 'PilasterPulse';
}
