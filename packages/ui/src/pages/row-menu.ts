import { Component } from 'effect/ui';
import type { Html } from 'effect/ui/html';
import { Button, DropdownMenu, EllipsisVerticalIcon, Icon } from '#repo/components/internal';
import { plainRow, type AnyRow, type Kit } from './kit.ts';
import { itemOf, linkItemOf } from './parts.ts';
import type { MenuItems } from './record-menu.ts';
import type { SavedChange } from './saved.ts';

export const rowMenuOf = (kit: Kit) => {
	const RecordMenu = kit.showsRecords
		? undefined
		: Component.lazy('RecordMenu', () =>
				import('./record-menu.ts').then(({ recordMenuOf }) => recordMenuOf(kit))
			);
	return <Msg>(
		h: Html.H<Msg>,
		{
			key,
			row,
			person,
			saved,
			others,
			onOpened,
			onPicked,
			onAction
		}: {
			readonly key: string;
			readonly row: AnyRow;
			readonly person: string;
			readonly saved: readonly SavedChange[];
			readonly others: MenuItems;
			readonly onOpened: () => Msg | undefined;
			readonly onPicked: (value: string) => Msg;
			readonly onAction: (action: string, row: AnyRow) => Msg;
		}
	) => {
		const label = `Actions for ${kit.titleOf(row, person)}`;
		const id = kit.recordIn(row);
		if (RecordMenu && id !== undefined && kit.mayAct(person))
			return RecordMenu(h, {
				key,
				props: { id, label, person, saved, others },
				onEmit: {
					Opened: onOpened,
					Picked: ({ value }) => onPicked(value),
					PickedAction: ({ action, row }) => onAction(action, row)
				},
				fallback: ({ _tag }) =>
					_tag === 'Failure'
						? DropdownMenu(h, {
								key: 'failed',
								props: {
									label,
									variant: 'ghost',
									size: 'icon-sm',
									items: [
										{
											value: 'why',
											label: 'The actions did not arrive. Reload the page to try again.',
											danger: false,
											closed: true,
											atFoot: true
										}
									]
								},
								onEmit: { Opened: () => undefined, Picked: () => undefined }
							})
						: Button(h, { variant: 'ghost', size: 'icon-sm', props: { disabled: true } })
								.attr('aria-label', label)
								.children(Icon(h, EllipsisVerticalIcon))
			});
		const { available } = row;
		const own = RecordMenu
			? []
			: [
					...kit.mainOffers(available).map(itemOf),
					...kit.otherOffers(available, person).map(itemOf),
					...kit.linksOn(row, person).map(linkItemOf)
				];
		const [first, ...rest] = others;
		const items = [...own, ...(first ? [{ ...first, apart: own.length > 0 }, ...rest] : [])];
		return (
			items.length > 0 &&
			DropdownMenu(h, {
				key,
				props: { label, variant: 'ghost', size: 'icon-sm', items },
				onEmit: {
					Opened: onOpened,
					Picked: ({ value }) =>
						others.some((item) => item.value === value)
							? onPicked(value)
							: onAction(value, plainRow(row))
				}
			})
		);
	};
};
