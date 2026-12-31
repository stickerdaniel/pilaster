import { CHECKED } from './checked.ts';
import { inputOutlinesOf, type AnyAction } from './action.ts';
import { checkCards, type AnyCard, type EachFits } from './cards.ts';
import { checkDashboards, type AnyDashboard } from './dashboard.ts';
import { declare, refuse, repeatedIn, type Mistake } from './declare.ts';
import { languagesOf, type Language } from './languages.ts';
import { ownListsOf } from './lens.ts';
import { checkLensRights, checkOwnLens, isOwn } from './own-lens.ts';
import { checkPages, type AnyPage } from './page.ts';
import { actionsOf, checkLists, checkResource, checkRights, type AnyResource } from './resource.ts';
import { startTagOf, type Command } from './right.ts';
import type { Shape } from './shape.ts';
import { checkWaits } from './waiting.ts';

export interface AnyPanel {
	readonly kind: 'Panel';
	readonly panelName: string;
	readonly resources: readonly AnyResource[];
	readonly dashboards: readonly AnyDashboard[];
	readonly cards: readonly AnyCard[];
	readonly pages: readonly AnyPage[];
	readonly leftOut: readonly Command[];
	readonly shape: Shape | 'auto';
	readonly showsWhoIsHere: boolean;
}

interface Served {
	readonly commands: readonly Command[];
}

type MoveOf<R> = R extends { readonly ordered: { readonly move: infer Move } } ? Move : never;
type CommandsIn<R extends AnyResource> = Extract<
	R['create'] | R['update'] | R['actions'][number] | (R extends AnyResource ? MoveOf<R> : never),
	AnyAction
>['command'];

type Forgotten<Api extends Served, Rs extends readonly AnyResource[], L extends Command> = Exclude<
	Exclude<Api['commands'][number], { readonly servesPanel: true }>['tag'],
	CommandsIn<Rs[number]>['tag'] | L['tag']
>;

type NamesAll<Tag extends string> = [Tag] extends [never]
	? unknown
	: Mistake<`${Tag} is served, but no resource names it and leftOut does not list it`>;

export interface PanelClass<
	Name extends string,
	Rs extends readonly AnyResource[],
	Ps extends readonly AnyPage[] = readonly []
> extends AnyPanel {
	new (_: never): object;
	readonly panelName: Name;
	readonly resources: Rs;
	readonly pages: Ps;
}

const checkLanguages = (resources: readonly AnyResource[]) => {
	const known = new Map<readonly Language[], string>();
	for (const resource of resources) {
		const { resourceName, schema } = resource;
		const inputs = actionsOf(resource).flatMap((action) =>
			inputOutlinesOf(action, schema).map(({ id, schema }) => [id, schema] as const)
		);
		for (const [field, text] of [...Object.entries(schema.fields), ...inputs]) {
			const languages = languagesOf(text);
			if (languages && !known.has(languages)) known.set(languages, `${resourceName}.${field}`);
		}
	}
	const [first, second] = known.values();
	if (second)
		refuse(
			`${first} and ${second} take their languages from two lists. Call Admin.Languages once, and use it for every text`
		);
};

const checkPanel = (
	{ panelName, resources, dashboards, cards, pages, leftOut }: AnyPanel,
	{ commands }: Served
) => {
	for (const resource of resources) {
		if (resource.kind !== 'Resource')
			refuse(
				`A resource of ${panelName} is no resource. A spread copies nothing from a class, so declare it with Admin.Resource.`
			);
		checkResource(resource);
		checkLists(resource, resources);
		checkWaits(resource);
		for (const lens of resource.lenses.filter(isOwn)) checkOwnLens(resource, lens);
	}
	const twice = repeatedIn(resources.map(({ resourceName }) => resourceName));
	if (twice) refuse(`Two resources are named ${twice}`);
	checkLanguages(resources.flatMap((resource) => [resource, ...ownListsOf(resource)]));
	checkDashboards({ panelName, dashboards, resources });
	checkCards({ panelName, cards, resources });
	checkPages(panelName, pages);
	const actions = resources.flatMap(actionsOf);
	const unserved = actions.find(({ command }) => !commands.includes(command));
	if (unserved)
		refuse(
			`${unserved.actionName} runs ${unserved.command.tag}, which the Api does not serve. Add the aggregate or the decision that takes it to the model of the Api, and to the names that this Api serves if it lists them`
		);
	const alone = actions.find(
		({ command, many }) =>
			many && !commands.some(({ tag, servesPanel }) => servesPanel && tag === startTagOf(command))
	);
	if (alone)
		refuse(
			`${alone.actionName} runs on many records, and the Api does not serve ${startTagOf(alone.command)}. Declare the resource with Records.Resource, spread Records.all into the model, and add the command to the names that this Api serves if it lists them`
		);
	const named = [...actions.map(({ command }) => command), ...leftOut];
	const forgotten = commands.filter((command) => !command.servesPanel && !named.includes(command));
	if (forgotten.length > 0)
		refuse(
			forgotten
				.map(({ tag }) => `${tag} is served, but no resource names it and leftOut does not list it`)
				.join('\n')
		);
};

const checkPanelRights = ({ resources }: AnyPanel) => {
	for (const resource of resources) {
		checkRights(resource);
		for (const lens of resource.lenses.filter(isOwn)) checkLensRights(resource, lens);
	}
};

export const Panel = <
	const Name extends string,
	Api extends Served,
	const Rs extends readonly AnyResource[],
	L extends Command = never,
	const Ps extends readonly AnyPage[] = readonly [],
	const Cs extends readonly AnyCard[] = readonly []
>(
	panelName: Name,
	options: {
		readonly serves: Api;
		readonly resources: Rs & NamesAll<Forgotten<Api, Rs, L>>;
		readonly dashboards?: readonly AnyDashboard[];
		readonly cards?: Cs & EachFits<Cs>;
		readonly pages?: Ps;
		readonly leftOut?: readonly L[];
		readonly shape?: Shape | 'auto';
		readonly showsWhoIsHere?: boolean;
	}
): PanelClass<Name, Rs, Ps> => {
	const panel = declare({
		kind: 'Panel' as const,
		panelName,
		resources: options.resources,
		dashboards: options.dashboards ?? [],
		cards: options.cards ?? [],
		pages: options.pages ?? ([] as readonly AnyPage[] as Ps),
		leftOut: options.leftOut ?? [],
		shape: options.shape ?? 'auto',
		showsWhoIsHere: options.showsWhoIsHere ?? true
	});
	if (CHECKED) checkPanel(panel, options.serves);
	checkPanelRights(panel);
	return panel;
};
