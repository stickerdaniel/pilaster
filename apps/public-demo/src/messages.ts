export type Header = [name: string, value: string];

export interface Asked {
	readonly url: string;
	readonly method: string;
	readonly headers: Header[];
	readonly body: string | null;
}

export type Told = { readonly status: number; readonly headers: Header[] } | Uint8Array | null;
