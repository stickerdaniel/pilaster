import * as Schema from 'effect/Schema';

declare module 'effect/Schema' {
	namespace Annotations {
		interface Annotations {
			readonly holdsMarkup?: true | undefined;
		}
	}
}

export const Markup = () => Schema.String.annotate({ holdsMarkup: true });
