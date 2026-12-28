import type { AddressLine } from '#repo/core/internal';
import { pageLanguage } from './page-language.ts';

type Order = readonly AddressLine[];

const CODE_FIRST: Order = ['street', 'line2', 'postalCode', 'city', 'country'];
const CITY_FIRST: Order = ['street', 'line2', 'city', 'postalCode', 'country'];
const LARGEST_FIRST: Order = ['country', 'postalCode', 'city', 'street', 'line2'];

const regionOf = (language: string) => new Intl.Locale(language).maximize().region ?? '';

export const postalOrder = (): Order => {
	const region = regionOf(pageLanguage());
	if (/AU|BR|CA|GB|IE|IN|NZ|US|ZA/.test(region)) return CITY_FIRST;
	return /CN|JP|KR|TW/.test(region) ? LARGEST_FIRST : CODE_FIRST;
};
