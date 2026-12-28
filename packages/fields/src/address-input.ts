import type { Html } from 'effect/ui/html';
import { LineInput } from './parts.ts';
import type { Entered } from './type.ts';

const addressInput =
	(inputmode: 'url' | 'email') =>
	<Msg>(h: Html.H<Msg>, entered: Entered<Msg>) =>
		LineInput(h, entered, { type: 'text', inputmode, autocapitalize: 'none', spellcheck: 'false' });

export const UrlInput = addressInput('url');
export const EmailInput = addressInput('email');
