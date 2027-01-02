import * as ByteSize from 'effect/ByteSize';

export const sizeText = (bytes: number, unit?: ByteSize.DecimalUnit) =>
	ByteSize.format(ByteSize.bytes(bytes), { system: 'decimal', precision: 1, unit });

export const partText = (part: number, whole: number) => {
	const total = sizeText(whole);
	const [, unit] = total.split(' ');
	return `${sizeText(part, unit as ByteSize.DecimalUnit).split(' ')[0]} of ${total}`;
};
