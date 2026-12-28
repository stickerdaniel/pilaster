import * as Schema from 'effect/Schema';
import { Parts } from '#repo/core';
import { MayOpenRooms } from '../acting.ts';
import { Records } from '../records.ts';

const Question = Schema.Struct({
	id: Schema.String,
	text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(200)).annotate({
		title: 'Question'
	}),
	kind: Schema.Literals(['text', 'yes or no', 'number', 'photo']),
	required: Schema.Boolean
});

const Checklist = Schema.Struct({
	id: Schema.String.annotate({ title: 'ID', admin: { as: 'id' } }),
	title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(60)),
	active: Schema.Boolean,
	questions: Parts(Question, { title: 'text', most: 200 })
}).check(
	Schema.makeFilter(({ questions }) => {
		const texts = questions.map(({ text }) => text.trim().toLowerCase());
		const again = texts.findIndex((text, index) => texts.indexOf(text) < index);
		return (
			again < 0 || {
				path: ['questions', again, 'text'],
				issue: 'Another question asks this already.'
			}
		);
	})
);

export class ChecklistRecord extends Records.Aggregate('Checklist', {
	schema: Checklist,
	right: MayOpenRooms,
	access: { questions: { readOnly: ({ person }) => person.role !== 'office' } }
}) {}

export class Checklists extends Records.Resource('Checklists', {
	from: ChecklistRecord,
	right: MayOpenRooms,
	title: 'title',
	search: ['title'],
	sorts: ['title'],
	list: ['title', 'questions', 'active'],
	detail: ['title', 'active', 'questions', 'id']
}) {}
