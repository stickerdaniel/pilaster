import type { Page } from '@playwright/test';
import { set } from './demo.ts';

const [handover] = set.checklists as [(typeof set.checklists)[number]];
const [first] = handover.questions as [(typeof handover.questions)[number]];

export const withQuestions = (count: number) => ({
	...set,
	bookings: set.bookings.slice(0, 8),
	checklists: [
		{
			...handover,
			questions: Array.from({ length: count }, (_, index) => ({
				...first,
				id: `q${index + 1}`,
				text: `Is step ${index + 1} done?`
			}))
		}
	]
});
export const EDIT = '/checklists/1/edit';

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const lines = (page: Page) =>
	page.getByRole('list').filter({ hasText: 'step' }).locator('> li');
export const line = (page: Page, text: string) =>
	page.locator('button[aria-expanded]').filter({ hasText: text });
export const question = (page: Page) => page.getByRole('textbox', { name: 'Question' });
