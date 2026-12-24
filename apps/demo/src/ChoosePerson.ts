import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { Command, Component, UiSchema } from 'effect/ui';
import { Html } from 'effect/ui/html';
import { Button, Combobox, Field, noteOf, Sessions, SignIn } from '#repo/ui';
import { tokenOf } from './acting.ts';
import { initialsOf } from './bookings/format.ts';
import { persons } from './fixtures.ts';

export const personWith = (id: string) => persons.find((person) => person.id === id);

export const ROLES = {
	office: { name: 'Office', text: 'Sees every booking and can create one.' },
	member: { name: 'Member', text: 'Sees their own bookings, creates none.' }
};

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
						return signIn({ person, token: tokenOf(person, id) });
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
			const id = h.id('person');
			const chosen = person === null ? undefined : personWith(person);
			return h.form
				.class('flex flex-col gap-6')
				.on('submit', ChooseMessage.Submitted())
				.children(
					Field(
						h,
						{
							id,
							label: 'Person',
							error: missing ? 'Choose a person.' : undefined,
							help: chosen ? ROLES[chosen.role].text : 'The demo asks for no password.'
						},
						Combobox(h, {
							key: 'person',
							props: {
								id,
								label: 'Person',
								placeholder: 'Choose a person',
								empty: 'No matches.',
								items: persons.map(({ id, name }) => ({
									value: id,
									label: name,
									initials: initialsOf(name)
								})),
								value: person,
								readonly: false,
								invalid: missing,
								describedBy: noteOf(id),
								autofocus: person === null
							},
							onEmit: { Picked: ({ value }) => ChooseMessage.Picked({ person: value }) }
						})
					),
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
	.pipe(Component.provide(OpenSession.layer));
