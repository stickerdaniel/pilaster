import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const merge = extendTailwindMerge({
	extend: { classGroups: { transition: [{ transition: ['control-colors', 'field-colors'] }] } }
});

export const cn = (...classes: ClassValue[]) => merge(clsx(classes));
