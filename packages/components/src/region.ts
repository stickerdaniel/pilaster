const languageIn = (own = 'en') => {
	try {
		const { language, region } = new Intl.Locale(own).maximize();
		if (language === 'en') return own;
		return region ? `en-${region}` : 'en';
	} catch {
		return 'en';
	}
};

export const TIME_LANGUAGE = languageIn(globalThis.navigator?.language);

const { hour12 } = new Intl.DateTimeFormat(TIME_LANGUAGE, { hour: 'numeric' }).resolvedOptions();

export const HAS_HALVES = hour12 === true;
const HOUR = { hour: HAS_HALVES ? 'numeric' : '2-digit' } as const;
export const CLOCK = { ...HOUR, minute: '2-digit' } as const;

export const timeFormat = (options: Intl.DateTimeFormatOptions) => {
	const formatter = new Intl.DateTimeFormat(TIME_LANGUAGE, options);
	return (at: number) => formatter.format(at);
};
