const regionOf = (locale: Intl.Locale) => locale.region ?? locale.maximize().region;

export const languageIn = (own: string | undefined) => {
	try {
		const locale = new Intl.Locale(own ?? 'en');
		if (locale.language === 'en') return String(locale);
		const region = regionOf(locale);
		return region === undefined ? 'en' : `en-${region}`;
	} catch {
		return 'en';
	}
};

export const TIME_LANGUAGE = languageIn(globalThis.navigator?.language);

const { hour12 } = new Intl.DateTimeFormat(TIME_LANGUAGE, { hour: 'numeric' }).resolvedOptions();

export const HAS_HALVES = hour12 === true;
export const HOUR = { hour: HAS_HALVES ? 'numeric' : '2-digit' } as const;
export const CLOCK = { ...HOUR, minute: '2-digit' } as const;

export const timeFormat = (options: Intl.DateTimeFormatOptions) => {
	const formatter = new Intl.DateTimeFormat(TIME_LANGUAGE, options);
	return (at: number) => formatter.format(at);
};
