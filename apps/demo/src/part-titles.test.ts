import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { expect, test } from 'vitest';
import { button, surface } from './testing/app.ts';
import { GUEST, openYard } from './testing/crates.ts';
import { picker, within } from './testing/forms.ts';

const oak = { id: 'oak', name: 'Oak crate' };
const pine = { id: 'pine', name: 'Pine crate' };
const FIRST = { id: 'first', crateId: 'oak', pieces: 4 };

const lineAt = (number: number, text: string) =>
	within(HtmlLocator.role('button', { name: new RegExp(`^${number}\\s*${text}`) }));

const opened = Effect.gen(function* () {
	const yard = yield* openYard;
	const { client, open } = yard;
	yield* Effect.forEach([oak, pine], (crate) => client.CreateCrate(crate));
	yield* client.CreatePass({ id: 'gate', name: 'North gate' });
	const { commits: atLeast } = yield* client.CreateTour({
		id: 'round',
		name: 'Round',
		stops: [FIRST],
		checks: [{ id: 'one', passId: 'gate' }]
	});
	yield* client.TourDetails({ id: 'round' }, { atLeast });
	const edit = Effect.fn(function* (person?: string) {
		const session = yield* open('/tours/round/edit', person);
		const press = (target: Parameters<typeof session.click>[0]) =>
			Effect.andThen(session.click(target), session.answered);
		return { session, press };
	});
	return { ...yard, edit };
});

test('the line of a part, its messages and the history name the record of its title', () =>
	Effect.gen(function* () {
		const { open, edit } = yield* opened;
		const { session, press } = yield* edit();
		yield* session.expect(lineAt(1, 'Oak crate')).toExist();
		yield* press(within(button('Add stop')));
		yield* press(picker('Crate'));
		yield* press(HtmlLocator.role('option', { name: 'Pine crate' }));
		yield* session.expect(lineAt(2, 'Pine crate')).toExist();
		yield* session.type(within(HtmlLocator.label('Pieces')), '2');
		yield* press(within(button('Remove stop 2')));
		yield* session.expect(Locator.text('Pine crate removed.')).toExist();
		yield* press(within(button('Restore Pine crate')));
		yield* press(within(button('Save')));
		yield* session.expect(surface).toBeAbsent();
		const page = yield* open('/tours/round');
		expect(page.root.text()).toContain('Stop Pine crate added');
	}).pipe(Effect.scoped, Effect.runPromise));

test('the line of a part whose record is deleted, or closed to the person, reads like its input', () =>
	Effect.gen(function* () {
		const { client, edit } = yield* opened;
		yield* client.ArchiveCrate({ id: 'oak' });
		const { commits: atLeast } = yield* client.DeleteCrate({ id: 'oak' });
		yield* client.TourDetails({ id: 'round' }, { atLeast });
		const { session, press } = yield* edit(GUEST);
		yield* press(lineAt(1, 'Deleted'));
		yield* session.expect(picker('Crate')).toHaveText('Deleted');
		yield* press(lineAt(1, 'gate'));
		yield* session.expect(picker('Pass')).toHaveText('gate');
	}).pipe(Effect.scoped, Effect.runPromise));
