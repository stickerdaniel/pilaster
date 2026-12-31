const ENDS = ['compositionend', 'focusin'];

export const watchWords = () => {
	let word: Promise<unknown> | undefined;
	const begins = () => {
		word = new Promise((end) => {
			for (const name of ENDS)
				window.addEventListener(name, () => requestAnimationFrame(end), { once: true });
		});
	};
	if (typeof window === 'undefined') return () => word;
	window.addEventListener('compositionstart', begins);
	return async () => {
		let last;
		do {
			last = word;
			await last;
		} while (last !== word);
		window.removeEventListener('compositionstart', begins);
	};
};
