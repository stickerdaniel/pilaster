import * as Effect from 'effect/Effect';
import { HtmlLocator } from 'effect/ui/html/testing';
import { Locator } from 'effect/ui/testing';
import { button, surface, visit } from './app.ts';
import { buildBoard, OFFICE } from './board.ts';

export const within = (locator: Parameters<typeof Locator.inside>[1]) =>
	Locator.inside(surface, locator);
export const input = (label: string | RegExp) => within(HtmlLocator.label(label));
export const picker = (name: string) => within(HtmlLocator.role('combobox', { name }));
export const alert = within(HtmlLocator.role('alert'));

export const openBoard = Effect.map(buildBoard, ({ views, ...board }) => ({
	...board,
	open: (url: string, person = OFFICE) => visit('', { url, person, views, measured: true })
}));

export const openForms = Effect.gen(function* () {
	const { client, open, sent } = yield* openBoard;
	const visit = (url: string, person?: string) =>
		Effect.gen(function* () {
			const session = yield* open(url, person);
			yield* session.answered;
			const click = (locator: Parameters<typeof session.click>[0]) =>
				Effect.andThen(session.click(locator), session.answered);
			return {
				...session,
				press: (name: string) => click(button(name)),
				submit: (name: string) => click(within(button(name))),
				pick: (field: string, choice: string) =>
					Effect.andThen(
						session.click(picker(field)),
						click(HtmlLocator.role('option', { name: choice }))
					)
			};
		});
	return { client, sent, visit };
});
