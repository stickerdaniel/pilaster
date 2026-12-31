import * as Effect from 'effect/Effect';
import * as SchemaIssue from 'effect/SchemaIssue';

const wordsOf = SchemaIssue.makeFormatterDefault();

export const readable = (defect: unknown) => {
	if (!(defect instanceof Error)) return defect;
	const { cause } = defect;
	return Object.assign(
		defect,
		SchemaIssue.isIssue(cause) && { message: wordsOf(cause), cause: undefined },
		!('toJSON' in defect) && { toJSON: () => defect.message }
	);
};

export const naming = <C extends object>(client: C): C =>
	new Proxy(client, {
		get: (target, name, self) => {
			const call: unknown = Reflect.get(target, name, self);
			if (typeof call !== 'function') return call;
			return new Proxy(call, {
				apply: (call, on, given) => {
					const answer: unknown = Reflect.apply(call, on, given);
					return Effect.isEffect(answer)
						? Effect.catchDefect(answer, (defect) => Effect.die(readable(defect)))
						: answer;
				}
			});
		}
	});
