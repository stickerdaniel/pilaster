import * as Schema from 'effect/Schema';
import type { Html } from 'effect/ui/html';
import { Button, Icon, PencilIcon } from '#repo/components/internal';
import type { Kit } from '../pages/kit.ts';
import type { Act, Edits } from './acts.ts';
import type * as InList from './in-list.ts';

let inList: typeof InList | undefined;

export const loadInList = async () => {
	inList ??= await import('./in-list.ts').catch(() => undefined);
};

export const isEditedInList = ({ resource, mayChange }: Kit, person: string) =>
	resource.editInList.length > 0 && mayChange(person);

export const editorsIn = (kit: Kit) => {
	let editors: ReturnType<typeof InList.editorsOf> | undefined;
	return (person: string) => {
		if (!inList || !isEditedInList(kit, person)) return undefined;
		return (editors ??= inList.editorsOf(kit));
	};
};

export const pencilsIn =
	<Msg>(
		h: Html.H<Msg>,
		kit: Kit,
		person: string,
		starts: ((field: string) => Msg | null | undefined) | undefined
	) =>
	(field: string) => {
		if (!isEditedInList(kit, person) || !kit.resource.editInList.includes(field)) return false;
		const start = starts?.(field) ?? undefined;
		return Button(h, {
			variant: 'ghost',
			size: 'icon-sm',
			class:
				'[button+&]:-ml-2 [&:has(+button)]:-mr-2 hidden max-md:inline-flex pointer-coarse:inline-flex',
			props: { disabled: !start, focusableWhenDisabled: true },
			onPress: start
		})
			.key('change')
			.attr('aria-label', `Change "${kit.field(field).title}" row by row`)
			.children(Icon(h, PencilIcon, 'text-muted-foreground'));
	};

export const KeptEdits = Schema.Unknown as unknown as Schema.Codec<Edits | null, unknown>;
export const AnyAct = Schema.Unknown as unknown as Schema.Codec<Act, unknown>;
