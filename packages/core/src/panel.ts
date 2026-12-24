import type { AnyAction } from './action.ts';
import { declare, type Mistake } from './declare.ts';
import type { AnyResource } from './resource.ts';
import type { Command } from './right.ts';
import type { Shape } from './shape.ts';

export interface AnyPanel {
	readonly kind: 'Panel';
	readonly panelName: string;
	readonly resources: readonly AnyResource[];
	readonly leftOut: readonly Command[];
	readonly shape: Shape | 'auto';
}

interface Served {
	readonly commands: readonly Command[];
}

type CommandsIn<R extends AnyResource> = Extract<
	R['create'] | R['update'] | R['actions'][number],
	AnyAction
>['command'];

type Forgotten<Api extends Served, Rs extends readonly AnyResource[], L extends Command> = Exclude<
	Api['commands'][number]['tag'],
	CommandsIn<Rs[number]>['tag'] | L['tag']
>;

type NamesAll<Tag extends string> = [Tag] extends [never]
	? unknown
	: Mistake<`${Tag} is served, but no resource names it and leftOut does not list it`>;

interface PanelClass<Name extends string, Rs extends readonly AnyResource[]> extends AnyPanel {
	new (_: never): object;
	readonly panelName: Name;
	readonly resources: Rs;
}

export const Panel = <
	const Name extends string,
	Api extends Served,
	const Rs extends readonly AnyResource[],
	L extends Command = never
>(
	panelName: Name,
	options: {
		readonly serves: Api;
		readonly resources: Rs & NamesAll<Forgotten<Api, Rs, L>>;
		readonly leftOut?: readonly L[];
		readonly shape?: Shape | 'auto';
	}
): PanelClass<Name, Rs> =>
	declare({
		kind: 'Panel' as const,
		panelName,
		resources: options.resources,
		leftOut: options.leftOut ?? [],
		shape: options.shape ?? 'auto'
	});
