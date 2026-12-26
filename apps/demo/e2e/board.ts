import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as KeyValueStore from 'effect/persistence/KeyValueStore';
import { BrowserHost } from 'effect/ui/html';
import {
	browserRouter,
	focusHeadings,
	openRows,
	SessionGate,
	sessionNow,
	Sessions,
	SignIn
} from '#repo/ui';
import { SessionEnded } from '../src/acting.ts';
import { ChoosePerson } from '../src/ChoosePerson.ts';
import { buildBoard } from '../src/testing/board.ts';
import '../src/app.css';

await Promise.allSettled([document.fonts.load('1em Geist')]);

const EXHIBITS = [
	{
		id: 'compass',
		title: { en: 'Pocket compass', de: 'Taschenkompass', fr: 'Boussole de poche' },
		pieces: 1,
		teaser: {
			en: 'A pilot carried it for thirty years.',
			de: 'Ein Lotse trug ihn dreißig Jahre lang.',
			fr: 'Un pilote l’a portée pendant trente ans.'
		},
		guide: {
			en: '## In the first case\n\nThe needle still points **north**. The lid has the name of the pilot.',
			de: '## In der ersten Vitrine\n\nDie Nadel zeigt noch nach **Norden**. Im Deckel steht der Name des Lotsen.',
			fr: '## Dans la première vitrine\n\nL’aiguille indique toujours le **nord**. Le nom du pilote est gravé dans le couvercle.'
		}
	},
	{
		id: 'lantern',
		title: { en: '', de: 'Hafenlaterne', fr: 'Lanterne du port' },
		pieces: 2,
		teaser: { en: '', de: 'Sie hing an der Einfahrt zum alten Hafen.', fr: '' },
		guide: {
			en: 'The glass is red on one side.\n\n- Ships kept to the left of it\n- It burned oil until 1931',
			de: 'Das Glas ist auf einer Seite rot.\n\n- Schiffe fuhren links daran vorbei\n- Bis 1931 brannte darin Öl',
			fr: ''
		}
	},
	{
		id: 'chart',
		title: { en: 'Chart of the bay', de: 'Karte der Bucht', fr: '' },
		pieces: 12,
		teaser: { en: 'Drawn from a rowing boat.', de: 'Von einem Ruderboot aus gezeichnet.', fr: '' },
		guide: { en: '', de: '', fr: '' }
	}
];

const app = Layer.unwrap(
	Effect.gen(function* () {
		const { client, views } = yield* buildBoard;
		for (const exhibit of EXHIBITS) {
			const { commits: atLeast } = yield* client.CreateExhibit(exhibit);
			yield* client.ExhibitCount({ search: '', filters: {} }, { atLeast });
		}
		return Layer.mergeAll(
			BrowserHost.mount(SessionGate, sessionNow, document.getElementById('app') ?? document.body),
			openRows,
			focusHeadings
		).pipe(
			Layer.provide(Layer.merge(views.layer, SignIn.toLayer(ChoosePerson))),
			Layer.provide(
				Sessions.layer({ ended: SessionEnded, home: views.home }).pipe(
					Layer.provide(KeyValueStore.layerStorage(() => sessionStorage))
				)
			),
			Layer.provide([
				browserRouter({ routes: views.routes }),
				KeyValueStore.layerStorage(() => localStorage)
			])
		);
	})
);

Effect.runFork(Layer.launch(app));
