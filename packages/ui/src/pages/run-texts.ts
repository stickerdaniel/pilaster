import { IMPORT, titleOfMany, wordsOf, type OwnRun, type RunLeftOut } from '#repo/core/internal';
import type { Kit } from './kit.ts';

export type RunKit = Pick<Kit, 'noun' | 'actionNamed' | 'field' | 'draws' | 'trends'>;

export interface Pace {
	readonly at: number;
	readonly settled: number;
}

const number = (count: number) => count.toLocaleString('en');
const actions = (count: number) => (count === 1 ? '1 action goes' : `${number(count)} actions go`);

export const isOver = ({ stands }: Pick<OwnRun, 'stands'>) => stands._tag === 'Ended';

const nameOf = ({ action }: OwnRun, kit: RunKit | undefined) =>
	kit?.actionNamed(action)?.title ?? wordsOf(action);

export const isImport = ({ action }: Pick<OwnRun, 'action'>) => action === IMPORT;

export const givenBy = ({ action }: Pick<OwnRun, 'action'>, kit: RunKit | undefined) =>
	kit?.actionNamed(action)?.gives;

const titleOfImport = ({ count }: OwnRun, { one, other }: RunKit['noun']) =>
	count === null ? `${IMPORT} ${other}` : `${IMPORT} ${number(count)} ${count === 1 ? one : other}`;

export const titleOfRun = (run: OwnRun, kit: RunKit | undefined) => {
	if (kit && isImport(run)) return titleOfImport(run, kit.noun);
	const action = kit?.actionNamed(run.action);
	if (action?.gives) return action.title;
	return kit && action ? titleOfMany(action, kit.noun, run.count) : wordsOf(run.action);
};

export const leftOutOf = ({ count, done, left, leftOut, stands }: OwnRun) => {
	if (stands._tag !== 'Ended' || count === null) return 0;
	const isCounted = stands.how === 'done' || (stands.how === 'canceled' && done + left > 0);
	return isCounted ? (leftOut ?? count - done - left) : 0;
};

export const savesOf = ({ left, leftOut = 0, stands }: OwnRun) => {
	if (stands._tag !== 'Ended' || stands.reason?._tag === 'FileMissing') return undefined;
	const count = leftOut + left;
	if (count === 0) return undefined;
	const rows = count === 1 ? 'row' : `${number(count)} rows`;
	return left > 0
		? `Save the ${rows} that stayed out`
		: `Save the ${count === 1 ? 'wrong row' : `${number(count)} wrong rows`}`;
};

const doneIn = (run: OwnRun) => {
	const leftOut = leftOutOf(run);
	return `${number(run.done)} done${leftOut > 0 ? `, ${number(leftOut)} left out` : ''}`;
};

const whyStopped = (run: OwnRun, kit: RunKit | undefined) => {
	const reason = run.stands._tag === 'Ended' ? run.stands.reason : null;
	const name = `"${nameOf(run, kit)}"`;
	switch (reason?._tag) {
		case 'RightGone':
			return `you may no longer use ${name}`;
		case 'PersonGone':
			return 'your account was closed';
		case 'ActionGone':
			return `${name} is no longer there`;
		case 'ListGone':
			return 'its list is no longer there for you';
		case 'ListRefused':
			return 'its list did not answer';
		case 'TookTooLong':
			return givenBy(run, kit) ? 'it took too long' : 'it took more than 7 days';
		case 'FieldUnseen':
			return kit
				? `the filter "${kit.draws(reason.field) ? kit.field(reason.field).title : wordsOf(reason.field)}" is closed to you`
				: 'a filter is closed to you';
		default:
			return 'the server ended it';
	}
};

const whyFailed = (reason: Extract<OwnRun['stands'], { readonly _tag: 'Ended' }>['reason']) => {
	if (reason?._tag === 'StoodStill') return 'Failed. It gave no sign for 10 minutes.';
	return reason?._tag === 'StorageRefused'
		? `Failed. The storage refused the file: ${reason.said}`
		: 'Failed. The server has the reason in its log.';
};

export const answerOfRun = (run: OwnRun, kit: RunKit | undefined) => {
	const { stands, done, left } = run;
	if (stands._tag === 'Waiting')
		return stands.before === 0
			? 'Waiting for its turn.'
			: `Waiting. ${actions(stands.before)} first.`;
	const gives = givenBy(run, kit);
	if (stands._tag === 'Working') return progressOf(stands, gives);
	switch (stands.how) {
		case 'done':
			if (gives) return run.result?._tag === 'File' ? 'The file is ready.' : 'Done.';
			return `${doneIn(run)}.`;
		case 'canceled':
			if (gives) return 'You stopped it.';
			return done === 0
				? 'You canceled it. Nothing has changed.'
				: `You stopped it. ${doneIn(run)}, ${number(left)} left.`;
		case 'failed':
			return whyFailed(stands.reason);
		default: {
			if (stands.reason?._tag === 'FileMissing') {
				const { came, of } = stands.reason;
				return `The file did not arrive. ${number(came)} of ${number(of)} ${of === 1 ? 'part' : 'parts'} came, and nothing was imported.`;
			}
			const rest = left === 0 ? '' : ` ${number(left)} ${left === 1 ? 'is' : 'are'} left.`;
			return `Stopped, because ${whyStopped(run, kit)}.${rest}`;
		}
	}
};

type Working = Extract<OwnRun['stands'], { readonly _tag: 'Working' }>;

export const progressOf = (
	{ done, total }: Pick<Working, 'done' | 'total'>,
	gives?: ReturnType<typeof givenBy>
) => {
	if (total > 0) return `${number(done)} of ${number(total)}`;
	return gives ? 'At work' : 'Starting';
};

export const turnsOf = ({ beside }: Pick<Working, 'beside'>) =>
	beside === 0
		? ''
		: `, in turns with ${beside === 1 ? '1 other action' : `${number(beside)} other actions`}`;

const about = (count: number, unit: string) =>
	`About ${number(count)} ${unit}${count === 1 ? '' : 's'} left`;

export const timeLeft = (
	{ done, total }: Pick<Working, 'done' | 'total'>,
	pace: Pace | null,
	at: number
) => {
	const settled = done - (pace?.settled ?? done);
	const took = at - (pace?.at ?? at);
	if (settled <= 0 || took <= 0 || done >= total) return undefined;
	const seconds = ((total - done) * took) / settled / 1000;
	if (seconds < 8) return 'A few seconds left';
	if (seconds < 55) return about(Math.ceil(seconds / 10) * 10, 'second');
	if (seconds < 55 * 60) return about(Math.round(seconds / 60), 'minute');
	return about(Math.round(seconds / 3600), 'hour');
};

export const reasonOf = (
	{ outcome, text, count }: Pick<RunLeftOut, 'outcome' | 'text' | 'count'>,
	run: OwnRun,
	kit: RunKit | undefined
): { readonly text: string; readonly counts: boolean } => {
	if (outcome === 'gone')
		return {
			text: `${number(count)} ${count === 1 ? 'was' : 'were'} removed or hidden meanwhile.`,
			counts: true
		};
	if (outcome === 'failed')
		return { text: `${number(count)} failed. The server has the reason in its log.`, counts: true };
	if (text !== null) return { text, counts: false };
	return {
		text:
			outcome === 'notNow'
				? `"${nameOf(run, kit)}" is not possible for ${count === 1 ? 'it' : 'them'} now.`
				: `The server refused ${count === 1 ? 'it' : 'them'}.`,
		counts: false
	};
};

export const againText = (verb: 'Continue with' | 'Try', count: number, of: number) => {
	const many = `${verb} ${number(count)}${of > count ? ` of ${number(of)}` : ''}`;
	return verb === 'Try' ? `${many} again` : many;
};

export const newsOf = (
	before: ReadonlyMap<string, boolean> | null,
	runs: readonly OwnRun[],
	kitOf: (resource: string) => RunKit | undefined
) =>
	runs.flatMap((run) => {
		const wasOver = before?.get(run.id);
		if (before === null || wasOver) return [];
		const kit = kitOf(run.resource);
		const title = titleOfRun(run, kit);
		if (isOver(run)) return [`${title}: ${answerOfRun(run, kit)}`];
		return wasOver === undefined ? [`${title}: started.`] : [];
	});
