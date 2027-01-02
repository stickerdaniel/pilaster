import type { Html } from 'effect/ui/html';
import { kbd } from './vega/kbd.ts';

export const Kbd = <Msg>(h: Html.H<Msg>) => h.kbd.class(kbd).attr('data-slot', 'kbd');
