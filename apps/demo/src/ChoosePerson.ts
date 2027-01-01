import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { fieldOf } from '#repo/core';
import { bindField, fieldTypes, ReadChoices } from '#repo/fields';
import { Button } from '#repo/components';
import { Sessions, SignIn } from '#repo/ui';
import { tokenOf } from './acting.ts';
import { Booking } from './booking.ts';
import type { Person } from './directory.ts';
import { persons } from './persons.ts';

const NOBODY: Person = { id: '', name: '', role: 'member', teamIds: [] };

export const personWith = (id: string) => persons.find((person) => person.id === id) ?? NOBODY;

export const ROLES = {
	office: { name: 'Office', text: 'Sees every booking, room and repair, and can create them.' },
	reception: {
		name: 'Reception',
		text: 'Sees every booking and room, but no prices and no internal repairs. Requests bookings, and changes none.'
	},
	member: { name: 'Member', text: 'Sees and changes their own bookings, creates none.' },
	porter: {
		name: 'Porter',
		text: 'Opens the booking of a room with an intercom from its link. Sees no list.'
	},
	caretaker: { name: 'Caretaker', text: 'Sees every room and its repairs, but no bookings.' }
};

const personField = bindField<string>(fieldTypes, fieldOf('person', Booking.fields.personId));

const AllPersons = ReadChoices.toLayer(() =>
	Effect.succeed({ entries: persons.map(({ id, name }) => ({ id, label: name })), complete: true })
);

const ChooseMessage = UiSchema.TaggedEnum({ Picked: { person: Schema.String }, Submitted: {} });

class OpenSession extends Command.Service<OpenSession>()('demo/OpenSession', {
	args: { person: Schema.String }
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Sessions,
			({ signIn }) =>
				({ person }) =>
					Effect.suspend(() => {
						const id = SecureRandom.uuidV4Unsafe();
						return signIn({ person: personWith(person), token: tokenOf(person, id) });
					})
		)
	);
}

export const ChoosePerson = Html.component({
	name: 'ChoosePerson',
	props: SignIn.props,
	model: Schema.Struct({ person: Schema.NullOr(Schema.String), missing: Schema.Boolean }),
	message: ChooseMessage,
	restore: false
})
	.make({
		init: ({ props }) => ({ person: props.person, missing: false }),
		update: {
			Picked: (_, { person }) => ({ person, missing: false }),
			Submitted: ($) => {
				const { person } = $.model;
				if (person === null) return $.evolve({ missing: true });
				return $.run(OpenSession.make({ person }));
			}
		},
		view: (h, { person, missing }) => {
			const chosen = person === null ? undefined : personWith(person);
			return h.form
				.class('flex flex-col gap-6')
				.on('submit', ChooseMessage.Submitted())
				.children(
					personField.input(h, {
						id: h.id('person'),
						drafts: { person: person ?? '' },
						label: chosen?.name,
						error: missing ? 'Choose a person.' : undefined,
						help: chosen ? ROLES[chosen.role].text : 'The demo asks for no password.',
						onChange: (value) => ChooseMessage.Picked({ person: value })
					}),
					h.div.class('flex justify-end max-md:*:flex-1').children(
						Button(h, {
							variant: 'default',
							size: 'default',
							props: { type: 'submit' }
						})
							.attr('autofocus', h.props.person === null ? undefined : '')
							.children(chosen ? `Sign in as ${chosen.name}` : 'Sign in')
					)
				);
		}
	})
	.pipe(Component.provide(Layer.merge(OpenSession.layer, AllPersons)));
