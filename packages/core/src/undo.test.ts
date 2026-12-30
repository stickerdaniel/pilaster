import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';
import { command, MayEnter, reads } from './testing/loans.ts';

const Lamp = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	day: Schema.String.pipe(Admin.lasting('The buyers got a mail.'))
});

const Light = command('LightLamp', { id: Schema.String });
const Dim = command('DimLamp', { id: Schema.String });
const DimWhy = command('DimLampWhy', { id: Schema.String, reason: Schema.String });

const own = { right: MayEnter, on: Lamp, given: { id: 'id' } } as const;
const dims = Admin.Action('Dim', { ...own, command: Dim, title: 'Dim' });
const lights = Admin.Action('Light', { ...own, command: Light, title: 'Light', undoneBy: Dim });

const lampsWith = (actions: readonly Admin.AnyAction[]) => () =>
	Admin.Resource('Lamps', {
		schema: Lamp,
		right: MayEnter,
		reads,
		title: 'name',
		actions: actions as never
	});

test('an action names the command that takes it back', () => {
	expect(lampsWith([lights, dims])).not.toThrow();
	expect(lights.undoneBy).toBe(Dim);
});

test('an opposite that no action of the resource sends stops the admin at the start', () => {
	expect(lampsWith([lights])).toThrow(
		'Light is undone by DimLamp, and no action of Lamps on a record sends it. Declare one'
	);
});

test('the types refuse an opposite that asks for more than an id', () => {
	const named = Admin.Action('Light', {
		...own,
		command: Light,
		title: 'Light',
		// @ts-expect-error The opposite asks for a reason.
		undoneBy: DimWhy
	});
	expect(named.undoneBy).toBe(DimWhy);
});

test('a field keeps the sentence for a change that nobody can take back', () => {
	const { fields } = Lamp;
	expect(Admin.fieldOf('day', fields.day).lasting).toBe('The buyers got a mail.');
	expect(Admin.fieldOf('name', fields.name).lasting).toBeUndefined();
});
