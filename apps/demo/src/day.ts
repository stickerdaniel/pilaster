const format = new Intl.DateTimeFormat('sv', { timeZone: 'Europe/Berlin', dateStyle: 'short' });

export const dayOf = (at: number) => format.format(at);
