import * as Schema from 'effect/Schema';
import { expect, test } from 'vitest';
import * as Admin from './internal.ts';

test('the refusal of a link that is out of use names its fixed value', () => {
	const site = 'https://example.com/fair';
	const Fair = Admin.keepUse(
		Schema.Struct({ id: Schema.String, isOpen: Schema.Boolean, site: Admin.Url() }),
		{ when: { site: { while: { isOpen: [true] }, else: site } }, derives: {} }
	);
	const asked = { id: 'fair', isOpen: false, site: 'https://example.com/other' };
	expect(Admin.useProblemsIn(Fair, asked, null, ['isOpen', 'site'])).toMatchObject([
		{ at: ['site'], text: `Leave this at ${site}. It is only used while Is open is Yes.` }
	]);
});
