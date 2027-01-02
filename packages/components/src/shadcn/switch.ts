import type { Html } from 'effect/ui/html';
import { Switch as SwitchPrimitive } from 'effect/ui/kit';
import { switchRoot, switchThumb } from './vega/switch.ts';

export const Switch = <Msg>(
	h: Html.H<Msg>,
	options: {
		readonly id: string;
		readonly checked: boolean;
		readonly describedBy?: string;
		readonly onToggle: (event: { readonly checked: boolean }) => NoInfer<Msg>;
	}
) =>
	SwitchPrimitive(h, {
		props: { checked: options.checked },
		onToggle: options.onToggle,
		view: (parts) =>
			parts
				.root(h.button.class(switchRoot))
				.id(options.id)
				.attrs({
					'data-slot': 'switch',
					'data-size': 'default',
					'aria-describedby': options.describedBy
				})
				.children(parts.thumb(h.span.class(switchThumb)).attr('data-slot', 'switch-thumb'))
	});
