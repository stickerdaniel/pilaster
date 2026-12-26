import * as Effect from 'effect/Effect';
import type * as Scope from 'effect/Scope';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { afterEach, expect, test, vi } from 'vitest';
import { generateFixtures } from '../fixtures.ts';
import { pagesWith } from '../pages.ts';
import { button, surface, visit } from '../testing/app.ts';
import { startDemo } from '../testing/server.ts';
import { Repairs } from './Repairs.ts';

const { set } = Effect.runSync(generateFixtures(Date.UTC(2027, 0, 4, 12), 1000));
const few = { ...set, bookings: set.bookings.slice(0, 8) };
vi.setConfig({ testTimeout: 60_000 });

const [target] = set.repairs as [(typeof set.repairs)[number]];
const PAGE = `/repairs/${target.id}`;
const FORM = `${PAGE}/edit`;

const FORMATTED = '## Plan\n\nBring **two** ladders:\n\n- one long\n- one [short](/rooms)';
const PLAIN = 'Plan Bring two ladders: one long one short';
const TABLE = '| Room | Key |\n| - | - |\n| Lab | 7 |\n\n';

const run = <A, E>(scenario: Effect.Effect<A, E, Scope.Scope>) =>
	Effect.runPromise(Effect.scoped(scenario));

const { access, list } = Repairs;
const declare = (changes: object) => Object.assign(Object.getPrototypeOf(Repairs), changes);
afterEach(() => declare({ access, list }));

type Session = Effect.Success<ReturnType<typeof visit>>;

const shown = (text: string) => Locator.text(text);
const alert = HtmlLocator.role('alert');
const input = HtmlLocator.label('Description (optional)');
const cost = HtmlLocator.label('Cost in coins (optional)');
const toggle = button('Show Markdown');
const press = (session: Session, target: Parameters<Session['click']>[0]) =>
	Effect.andThen(session.click(target), session.answered);

const openForm = Effect.fn(function* (
	description: string,
	options: Parameters<typeof visit>[1] = {}
) {
	const { url, client } = yield* startDemo({
		...few,
		repairs: [{ ...target, description }, ...set.repairs.slice(1)]
	});
	const session = yield* visit(url, { url: FORM, ...options });
	yield* session.answered;
	const stored = Effect.map(client.RepairDetails({ id: target.id }), (found) => found?.record);
	return { session, stored, client };
});

test('a list, a list of another record and the history show a formatted text as plain words', () =>
	run(
		Effect.gen(function* () {
			declare({ list: ['title', 'description'] });
			const views = pagesWith({});
			const { session, client } = yield* openForm(FORMATTED, { url: '/repairs', views });
			const rowWith = (text: string) => session.rows().find((row) => row.includes(text));
			expect(rowWith('Plan')).toContain(`${target.title}${PLAIN}`);
			yield* session.follow(`/rooms/${target.roomId}`);
			yield* session.answered;
			expect(rowWith('Plan')).toContain(`${target.title}${PLAIN}`);

			const changes = { description: '## Plan\n\nBring *three* ladders.' };
			yield* client.UpdateRepair({ id: target.id, revision: 1, changes });
			const bold = { description: '## Plan\n\nBring **three** ladders.' };
			yield* client.UpdateRepair({ id: target.id, revision: 2, changes: bold });
			yield* session.follow(PAGE);
			yield* session.answered;
			yield* session
				.expect(shown(`Description ${PLAIN} →changed to Plan Bring three ladders.`))
				.toExist();
			yield* session
				.expect(
					shown(
						'Description ## Plan Bring *three* ladders. →changed to ## Plan Bring **three** ladders.'
					)
				)
				.toExist();
		})
	));

test('a text the editor cannot show stays Markdown, says why and is saved as typed', () =>
	run(
		Effect.gen(function* () {
			const { session, stored } = yield* openForm(TABLE);
			yield* session.expect(input).toHaveValue(TABLE);
			yield* session
				.expect(shown('This text has a table, which the editor cannot show, so it stays Markdown.'))
				.toExist();
			yield* session.expect(toggle).toHaveAttribute('aria-disabled', 'true');
			yield* session.type(cost, '7');
			yield* session.expect(shown('1 unsaved change')).toExist();
			yield* press(session, button('Save'));
			expect(yield* stored).toMatchObject({ cost: 7, description: TABLE });

			yield* session.follow(FORM);
			yield* session.answered;
			const typed = `  ${TABLE}<b>&copy;</b> `;
			yield* session.type(input, typed);
			yield* press(session, button('Save'));
			expect(yield* stored).toMatchObject({ description: typed });
		})
	));

test('a text that nobody changed is no change, and the form closes without a question', () =>
	run(
		Effect.gen(function* () {
			for (const text of ['* one\n* two\n\n__three__ ', TABLE]) {
				const { session, stored } = yield* openForm(text);
				if (text !== TABLE) yield* session.click(toggle);
				yield* session.expect(input).toHaveValue(text);
				yield* session.type(input, 'x');
				yield* session.expect(shown('1 unsaved change')).toExist();
				yield* session.type(input, text);
				yield* session.expect(shown('No unsaved changes')).toExist();
				yield* press(session, button('Cancel'));
				yield* session.expect(surface).toBeAbsent();
				expect(yield* stored).toMatchObject({ description: text, revision: 1 });
			}
		})
	));

test('the limit of the schema counts the Markdown, and the form refuses a longer text at its input', () =>
	run(
		Effect.gen(function* () {
			const { session, stored } = yield* openForm('**Bring** a ladder.');
			yield* session.expect(shown('981 characters left')).toExist();
			yield* session.click(toggle);
			yield* session.type(input, `**${'x'.repeat(998)}**`);
			yield* session.expect(shown('2 characters too many')).toExist();
			yield* press(session, button('Save'));
			yield* session.expect(alert).toHaveText('Shorten this to 1000 characters.');
			yield* session.expect(input).toHaveAttribute('aria-invalid', 'true');
			expect(yield* stored).toMatchObject({ revision: 1 });
			yield* session.type(input, `**${'x'.repeat(996)}**`);
			yield* session.expect(alert).toBeAbsent();
			yield* press(session, button('Save'));
			expect(yield* stored).toMatchObject({ description: `**${'x'.repeat(996)}**` });
		})
	));

test('a text somebody else changed meanwhile is refused at its input, and one click takes theirs', () =>
	run(
		Effect.gen(function* () {
			const { session, stored, client } = yield* openForm('Bring a ladder.');
			yield* session.click(toggle);
			yield* session.type(input, 'Bring *my* ladder.');
			const changes = { description: FORMATTED };
			yield* client.UpdateRepair({ id: target.id, revision: 1, changes });
			yield* press(session, button('Save'));
			yield* session.expect(alert).toHaveText(new RegExp(` changed it to ${PLAIN}\\. Save again`));
			yield* session.expect(input).toHaveValue('Bring *my* ladder.');
			yield* session.click(button('Use their value for description'));
			yield* session.expect(input).toHaveValue(FORMATTED);
			yield* session.expect(shown('No unsaved changes')).toExist();
			expect(yield* stored).toMatchObject({ description: FORMATTED, revision: 2 });
		})
	));

test('a locked text is readable and has no buttons, and a busy form locks the buttons', () =>
	run(
		Effect.gen(function* () {
			const bar = HtmlLocator.role('toolbar', { name: 'Format' });
			const { session } = yield* openForm(FORMATTED);
			yield* session.type(cost, '7');
			yield* session.hold(['UpdateRepair']);
			yield* session.click(button('Save'));
			for (const name of ['Bold', 'Numbered list', 'Link'])
				yield* session.expect(button(name)).toHaveAttribute('aria-disabled', 'true');
			yield* session.expect(input).toHaveAttribute('aria-readonly', 'true');
			yield* session.answered;

			declare({ access: { ...access, description: { readOnly: () => true } } });
			const locked = yield* openForm(FORMATTED, { url: FORM, views: pagesWith({}) });
			const text = HtmlLocator.role('textbox', { name: 'Description' });
			yield* locked.session.expect(text).toHaveAttribute('aria-readonly', 'true');
			yield* locked.session
				.expect(Locator.inside(text, HtmlLocator.role('heading', { name: 'Plan' })))
				.toExist();
			yield* locked.session.expect(bar).toBeAbsent();
		})
	));
