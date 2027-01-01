import { Component } from 'effect/ui';

export const LateTip = Component.lazy('Tip', () => import('./tip.ts').then(({ Tip }) => Tip));
export const loadTip = () => LateTip.preload().catch(() => undefined);
