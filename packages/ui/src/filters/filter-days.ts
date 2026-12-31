import { toInput } from '#repo/fields/internal';

export const DAY = 86_400_000;

export const todayOf = (now = Date.now()) => toInput(now).slice(0, 10);
