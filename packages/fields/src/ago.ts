import { ClippedText } from '#repo/components/internal';
import { dateTime } from './date-time.ts';
import { dayAndTime, isAhead, pastTime, timeSince } from './time.ts';
import type { FieldType, Shown } from './type.ts';

const since = ({ value, now = value }: Shown<number>) =>
	isAhead(value, now) ? dayAndTime(value) : timeSince(value, now);

export const ago: FieldType<number> = {
	...dateTime,
	cell: (h, shown) => ClippedText(h, since(shown)),
	display: (h, { value, now = value }) =>
		h.span.children(
			h.span.class('mr-2').children(pastTime(value, now)),
			!isAhead(value, now) &&
				h.span.class('inline-block text-muted-foreground').children(timeSince(value, now))
		)
};
