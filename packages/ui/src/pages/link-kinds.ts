import { relationOf } from '#repo/core/internal';
import type { Kit } from './kit.ts';

export const linkKindsAt = ({ whole, setup }: Pick<Kit, 'whole' | 'setup'>) =>
	setup.panel.resources.filter(({ between, schema }) =>
		between?.some((field) => {
			const relation = schema.fields[field] && relationOf(schema.fields[field]);
			return relation?.() === whole.schema;
		})
	);
