import { Component } from 'effect/ui';

export const Adding = Component.lazy('Adding', () =>
	import('./adding.ts').then(({ Adding }) => Adding)
);
