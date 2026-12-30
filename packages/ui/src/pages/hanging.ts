import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { Subscription, type View } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import {
	Anchor,
	anchorNote,
	cn,
	ExternalLinkIcon,
	EyeOffIcon,
	Icon
} from '#repo/components/internal';
import {
	fieldOf,
	hangingFor,
	holdsReferences,
	marksArchived,
	namingOf,
	sentAs,
	withArticle,
	type AnyAction,
	type Naming
} from '#repo/core/internal';
import { queriesOf } from '../resource/resource-queries.ts';
import { ARCHIVED } from './archive.ts';
import type { AnyRow, Kit } from './kit.ts';
import { routeTo } from './routes.ts';
import type { Many } from './selection.ts';

export interface Seen {
	readonly open: boolean;
	readonly turn: number;
	readonly tries: number;
	readonly row: AnyRow | null;
	readonly many: Many | null;
	readonly person: string;
}

type Held = Readonly<Record<string, unknown>>;
interface Asking {
	readonly open: boolean;
	readonly seen: Seen;
	readonly weighed: Held | null;
}
type Learned = {
	readonly counts?: Readonly<Record<string, number | null>>;
	readonly waited?: boolean;
	readonly rested?: boolean;
};
type Weighed = {
	readonly stands: 'weighs' | 'free' | 'asks';
	readonly rested: boolean;
	readonly counts: Readonly<Record<string, number | null>>;
};

type Asked = Readonly<Record<string, readonly unknown[]>>;

interface Line {
	readonly key: string;
	readonly naming: Naming;
	readonly asked: Asked;
	readonly open: Asked | undefined;
}

const MOST_IN_ADDRESS = 6000;
const START: Weighed = { stands: 'weighs', rested: false, counts: {} };

const weighedIn = ({ seen, weighed }: Asking) =>
	(weighed as Weighed | null) ?? (seen.open && seen.tries === 0 ? START : undefined);

const LINE = '-mt-px flex items-start gap-3 border-t px-3 py-3';

const archivesIn = ({ resource }: Naming) =>
	resource.filters.includes(ARCHIVED) &&
	(marksArchived(resource) || resource.actions.some(({ archives }) => archives));

export const hangingOf = (kit: Kit, action: AnyAction) => {
	const { resource, noun, setup } = kit;
	const { panel, routes, personOf, holds } = setup;
	const naming = namingOf(resource, panel.resources);

	const planOf = ({ row, many, person }: Seen) => {
		const chosen = many?.chosen;
		const ids = many
			? chosen && 'ids' in chosen
				? chosen.ids
				: undefined
			: row && [row.record.id];
		const isAlone = !many || many.count === 1;
		const found = hangingFor(ids ? naming : [], { person: personOf(person), holds: holds(person) });
		const lines = found.counted.map(({ open, ...naming }, index): Line => {
			const asked: Asked = {
				[naming.field]: ids ?? [],
				...(archivesIn(naming) && { [ARCHIVED]: action.removes ? [false, true] : [false] })
			};
			return {
				key: String(index),
				naming,
				asked,
				open: open && {
					...asked,
					...(open as Asked),
					...(archivesIn(naming) && { [ARCHIVED]: [false] })
				}
			};
		});
		const them = isAlone ? `this ${noun.one}` : 'them';
		const unseen = `Records that you cannot see may name ${them} too.`;
		const sentences = [
			...found.inParts.map(({ resource, field }) => {
				const { other } = resource.noun;
				const said = `${other.charAt(0).toUpperCase()}${other.slice(1)}`;
				return `${said} may name ${them} in their ${titleIn({ resource, field })}.`;
			}),
			found.uncounted && `Records that the panel cannot count may name ${them} too.`,
			found.unseen && unseen,
			!ids && naming.length > 0 && 'Other records may name some of them.'
		].filter((sentence) => sentence !== false);
		const facts =
			action.command === resource.erases
				? ([
						[
							'Goes',
							isAlone
								? 'Its values, its name and its history'
								: 'Their values, their names and their histories'
						],
						['Stays', `Records that name ${isAlone ? 'it' : 'them'} will show "Deleted".`]
					] as const)
				: [];
		const isSilent = facts.length + lines.length + sentences.length === 0;
		return { isAlone, isSilent, facts, lines, sentences, unseen };
	};

	const titleIn = ({ resource, field }: Pick<Naming, 'resource' | 'field'>) =>
		fieldOf(field, resource.schema.fields[field] ?? Schema.Never).title.toLowerCase();

	const keysIn = ({ key, open }: Line) => (open ? [key, `${key} open`] : [key]);

	const isSettled = (lines: readonly Line[], { counts }: Weighed) =>
		lines.flatMap(keysIn).every((key) => key in counts);

	const countOf = (key: string, { naming }: Line, asked: Asked) => {
		const { Holds } = queriesOf(naming.resource);
		return Effect.flatten(Holds).pipe(
			Effect.flatMap(({ source, whileSignedIn }) =>
				whileSignedIn(source.total({ search: '', filters: sentAs(naming.resource, asked) }))
			),
			Effect.timeout('1 second'),
			Effect.catchCause(() => Effect.succeed(null)),
			Effect.map((count): Learned => ({ counts: { [key]: count } }))
		);
	};

	const steps = <Msg>(seen: Seen, weighed: Weighed, told: (learned: Learned) => Msg) => {
		const { lines } = planOf(seen);
		if (!seen.open || seen.tries > 0) return [];
		const step = <R>(id: string, learned: Stream.Stream<Learned, never, R>) =>
			Subscription.make('weigh', `${seen.turn} ${id}`, () => Stream.map(learned, told));
		const pause = (length: '200 millis' | '500 millis', learned: Learned) =>
			Stream.fromEffect(Effect.as(Effect.sleep(length), learned));
		return [
			!isSettled(lines, weighed) &&
				step(
					'count',
					Stream.mergeAll(
						lines.flatMap((line) => [
							Stream.fromEffect(countOf(line.key, line, line.asked)),
							...(line.open
								? [Stream.fromEffect(countOf(`${line.key} open`, line, line.open))]
								: [])
						]),
						{ concurrency: 'unbounded' }
					)
				),
			weighed.stands === 'weighs' &&
				step('wait', Stream.concat(Stream.succeed({}), pause('200 millis', { waited: true }))),
			weighed.stands === 'asks' &&
				!weighed.rested &&
				step('rest', pause('500 millis', { rested: true }))
		];
	};

	const after = (seen: Seen, before: Weighed, learned: Learned): Weighed => {
		const { lines, sentences } = planOf(seen);
		const weighed = {
			...before,
			rested: before.rested || learned.rested === true,
			counts: { ...before.counts, ...learned.counts }
		};
		if (before.stands !== 'weighs') return weighed;
		const settled = isSettled(lines, weighed);
		const isFree =
			settled &&
			sentences.length === 0 &&
			lines.every(({ key }) => weighed.counts[key] === 0) &&
			kit.runsAtOnce(action, seen, seen.person);
		if (isFree) return { ...weighed, stands: 'free' };
		if (!settled && !learned.waited) return weighed;
		return { ...weighed, stands: 'asks' };
	};

	const hrefOf = ({ naming, asked }: Line) => {
		const search = { ...asked };
		if (search[ARCHIVED]?.length === 1) delete (search as Record<string, unknown>)[ARCHIVED];
		const href = routes.print(routeTo(naming.resource.resourceName, 'list', { search }));
		return href.length > MOST_IN_ADDRESS ? undefined : href;
	};

	const draw = <Msg>(h: Html.H<Msg>, seen: Seen, { counts }: Weighed) => {
		const { isAlone, isSilent, facts, lines, sentences, unseen } = planOf(seen);
		const strong = (words: string) => h.b.class('font-medium').children(words);
		const bar = () => h.span.class('inline-block size-4 rounded-sm bg-muted align-middle');
		const goes = (words: View.Children<Msg>) =>
			h.span.class('underline decoration-foreground/25 underline-offset-4').children(words);
		const number = (count: number) => count.toLocaleString('en');

		const roleIn = ({ resource, field }: Naming) => {
			const title = titleIn({ resource, field });
			const holdsMany = holdsReferences(resource.schema.fields[field] ?? Schema.Never);
			if (title === (holdsMany ? noun.other : noun.one)) return undefined;
			return { as: holdsMany ? 'among' : 'as', title };
		};

		const namesIn = (naming: Naming, isFirst: boolean, isOne: boolean) => {
			const role = roleIn(naming);
			const verb = isOne ? 'names' : 'name';
			const it = isFirst ? `this ${noun.one}` : 'it';
			if (!role) return `${verb} ${isAlone ? it : 'them'}`;
			return `${verb} ${isAlone ? it : 'one'} ${role.as} ${isOne ? 'its' : 'their'} ${role.title}`;
		};

		const openIn = (line: Line, count: number | undefined) => {
			if (!line.open || count === 0) return [];
			const open = counts[`${line.key} open`];
			const [it, them] = line.naming.other ? ['this link', 'these links'] : ['it', 'them'];
			if (open === undefined) return [', ', bar(), ` of ${them} open`];
			if (open === null) return [', and the number of open ones is unknown right now'];
			if (count === 1) return [', ', strong(`and ${it} is ${open === 0 ? 'not open' : 'open'}`)];
			return [', ', strong(`${open === 0 ? 'none' : number(open)} of ${them} open`)];
		};

		const wordsOf = ({ naming, key }: Line, isFirst: boolean) => {
			const { noun: own } = naming.resource;
			const { other } = naming;
			if (!other)
				return {
					counted: own,
					says: (isOne: boolean) => namesIn(naming, isFirst, isOne),
					isPlain: !roleIn(naming),
					ending: ''
				};
			const count = counts[key];
			const it = isFirst ? `this ${noun.one}` : 'it';
			const goesToo =
				action.command === resource.erases
					? `. ${count === 1 ? 'This link' : 'These links'} will be deleted too.`
					: '';
			if (isAlone && other.isShared)
				return {
					counted: own,
					says: (isOne: boolean) =>
						isOne
							? `links ${it} with ${withArticle(other.noun.one)}`
							: `link ${it} with ${other.noun.other}`,
					isPlain: false,
					ending: goesToo
				};
			if (isAlone)
				return {
					counted: other.noun,
					says: (isOne: boolean) => `${isOne ? 'is' : 'are'} linked with ${it}`,
					isPlain: false,
					ending: goesToo
				};
			return {
				counted: own,
				says: (isOne: boolean) =>
					isOne
						? `links ${count === 0 ? 'them' : 'one of them'} with ${withArticle(other.noun.one)}`
						: `link them with ${other.noun.other}`,
				isPlain: false,
				ending: goesToo
			};
		};

		const sentenceOf = (line: Line, isFirst: boolean) => {
			const { counted, says, isPlain, ending } = wordsOf(line, isFirst);
			const { one, other } = counted;
			const count = counts[line.key];
			if (count === null)
				return [
					'The number of ',
					goes([other]),
					!isPlain && ` that ${says(false)}`,
					' is unknown right now',
					ending || '.'
				];
			if (count === undefined)
				return [goes([bar(), ` ${other}`]), ` ${says(false)}`, ...openIn(line, count), ending];
			if (count === 0) return ['No ', goes([one]), ` ${says(true)}`];
			return [
				goes([strong(number(count)), ` ${count === 1 ? one : other}`]),
				` ${says(count === 1)}`,
				...openIn(line, count),
				ending
			];
		};

		if (isSilent) return undefined;
		return h.div
			.key('hanging')
			.class(cn('not-last:mb-5', seen.many && '-mt-3'))
			.children(
				h.div
					.class('overflow-hidden rounded-md border')
					.attrs({ 'data-slot': 'hanging', 'aria-live': 'polite' })
					.children(
						facts.length > 0 &&
							h.dl.children(
								facts.map(([label, words]) =>
									h.div
										.key(label)
										.class(LINE)
										.children(
											h.dt.class('w-12 shrink-0 font-medium').children(label),
											h.dd.class('min-w-0 flex-1 text-pretty').children(words)
										)
								)
							),
						lines.map((line, index) => {
							const href = hrefOf(line);
							const says = h.span
								.class('min-w-0 flex-1 text-pretty tabular-nums')
								.children(...sentenceOf(line, index === 0));
							if (href === undefined) return h.p.key(line.key).class(LINE).children(says);
							const destination = { href, opens: 'newTab' as const };
							return Anchor(h, destination)
								.key(line.key)
								.class(LINE)
								.children(
									says,
									anchorNote(h, destination),
									Icon(h, ExternalLinkIcon, 'mt-0.5 size-4 shrink-0 text-muted-foreground')
								);
						}),
						sentences.map((sentence) =>
							h.p
								.key(sentence)
								.class(cn(LINE, 'text-muted-foreground'))
								.children(
									h.span.class('min-w-0 flex-1 text-pretty').children(sentence),
									sentence === unseen && Icon(h, EyeOffIcon, 'mt-0.5 size-4 shrink-0')
								)
						)
					)
			);
	};

	const wordsFor = ({ person }: Seen, { count }: Many) => {
		const mayRestore = resource.actions.some(
			({ restores, right }) => restores && holds(person)(right)
		);
		return {
			...(action.command === resource.erases && { text: 'Nobody will be able to restore them.' }),
			...(action.archives && {
				text: `They will leave the list.${mayRestore ? ' You can restore them.' : ''}`
			}),
			...(count !== 1 &&
				action.dismiss === `Keep ${noun.one}` && {
					dismiss: `Keep ${count === null ? '' : `${count.toLocaleString('en')} `}${noun.other}`
				})
		};
	};

	return {
		steps: <Msg>(asking: Asking, told: (learned: Held) => Msg) => {
			const weighed = weighedIn(asking);
			return asking.open && weighed ? steps(asking.seen, weighed, told) : [];
		},
		after: (asking: Asking, learned: Held) => {
			const weighed = weighedIn(asking);
			return weighed && after(asking.seen, weighed, learned as Learned);
		},
		askedOf: <Msg>(h: Html.H<Msg>, asking: Asking) => {
			const { seen } = asking;
			const weighed = weighedIn(asking);
			if (!weighed) return undefined;
			if (weighed.stands !== 'asks')
				return { box: undefined, props: seen.tries === 0 ? { open: false } : {} };
			const { isSilent, lines } = planOf(seen);
			return {
				box: draw(h, seen, weighed),
				props: {
					...(seen.many && wordsFor(seen, seen.many)),
					...(!isSilent && { holds: !weighed.rested || !isSettled(lines, weighed) })
				}
			};
		}
	};
};
export type Hangs = ReturnType<typeof hangingOf>;
