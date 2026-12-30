export const LOOKS = ['light', 'dark'] as const;
type Look = (typeof LOOKS)[number];
export type Size = 'desktop' | 'phone';

export interface Row {
	readonly title: string;
	readonly screens: ReadonlyArray<{
		readonly title: string;
		readonly pictures: Readonly<Record<string, Readonly<Record<Look, string>>>>;
	}>;
}

interface Place {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export const canvas = (rows: readonly Row[]) => {
	const SIZES: Readonly<Record<Size, readonly [width: number, height: number]>> = {
		desktop: [1440, 900],
		phone: [390, 844]
	};
	const [GAP, BETWEEN, HEAD, FOOT] = [100, 260, 420, 220];
	const [LEAST, MOST, STEP] = [0.02, 4, 1.5];
	const isTall = innerHeight > innerWidth;
	const columns = isTall ? 2 : 6;
	const find = (id: string) => document.getElementById(id) as HTMLElement;
	const [board, world, toggle] = [find('board'), find('world'), find('look')];
	const lines = Math.max(...Object.values(SIZES).map(([, height]) => height));
	const drawn: Array<{ img: HTMLImageElement; looks: Readonly<Record<Look, string>> }> = [];
	let look: Look = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
	let at = { x: 0, y: 0, scale: 1 };
	let whole = { x: 0, y: 0, width: 0, height: 0 };

	const between = (least: number, size: number, most: number) =>
		Math.min(most, Math.max(least, size));
	const draw = () => {
		world.style.transform = `translate(${at.x}px, ${at.y}px) scale(${at.scale})`;
		world.style.setProperty('--title', `${between(64, 17 / at.scale, 190)}px`);
		world.style.setProperty('--name', `${between(32, 12 / at.scale, 130)}px`);
	};
	const show = ({ x, y, width, height }: Place, room = 24) => {
		const [wide, high] = [innerWidth - room * 2, innerHeight - room - 76];
		const scale = Math.min(wide / width, high / height);
		at = {
			scale,
			x: (innerWidth - width * scale) / 2 - x * scale,
			y: room + (high - height * scale) / 2 - y * scale
		};
		draw();
	};
	const zoom = (by: number, x = innerWidth / 2, y = innerHeight / 2) => {
		const scale = between(LEAST, at.scale * by, MOST);
		const ratio = scale / at.scale;
		at = { scale, x: x - (x - at.x) * ratio, y: y - (y - at.y) * ratio };
		draw();
	};
	const paint = () => {
		document.documentElement.dataset['look'] = look;
		toggle.textContent = look === 'dark' ? 'Light' : 'Dark';
		for (const { img, looks } of drawn) img.src = looks[look];
	};

	const placeOf = new Map<Element, Place>();
	const add = (name: string, looks: Readonly<Record<Look, string>>, place: Place) => {
		const screen = document.createElement('button');
		const img = new Image();
		screen.dataset['picture'] = '';
		screen.setAttribute('aria-label', name);
		for (const side of ['width', 'height'] as const) screen.style[side] = `${place[side]}px`;
		screen.style.left = `${place.x}px`;
		screen.style.top = `${place.y}px`;
		img.alt = '';
		img.draggable = false;
		screen.append(img);
		screen.addEventListener('focus', () => screen.matches(':focus-visible') && show(place, 12));
		screen.addEventListener('click', ({ detail }) => detail === 0 && show(place, 12));
		world.append(screen);
		placeOf.set(screen, place);
		drawn.push({ img, looks });
	};
	const write = (tag: string, text: string, x: number, y: number) => {
		const element = document.createElement(tag);
		element.textContent = text;
		element.style.left = `${x}px`;
		element.style.top = `${y}px`;
		world.append(element);
	};
	const cell = Object.values(SIZES).reduce((sum, [width]) => sum + width + GAP, -GAP);
	let y = 0;
	for (const { title, screens } of rows) {
		write('h2', title, 0, y);
		screens.forEach(({ title: name, pictures }, index) => {
			const column = index % columns;
			if (index > 0 && column === 0) y += lines + FOOT;
			let x = column * (cell + BETWEEN);
			write('p', name, x, y + HEAD);
			for (const [size, [width, height]] of Object.entries(SIZES)) {
				const looks = pictures[size];
				if (looks) add(`${title}, ${name}, ${size}`, looks, { x, y: y + HEAD, width, height });
				x += width + GAP;
			}
			whole = { ...whole, width: Math.max(whole.width, x - GAP) };
		});
		y += HEAD + lines + FOOT;
	}
	whole = { ...whole, height: y - FOOT };

	const fingers = new Map<number, { readonly x: number; readonly y: number }>();
	let travelled = 0;
	const span = () => {
		const [a = { x: 0, y: 0 }, b = a] = fingers.values();
		return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, far: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
	};
	board.addEventListener('pointerdown', ({ pointerId, clientX: x, clientY: y }) => {
		board.setPointerCapture(pointerId);
		fingers.set(pointerId, { x, y });
		if (fingers.size === 1) travelled = 0;
		board.classList.add('moves');
	});
	board.addEventListener('pointermove', ({ pointerId, clientX: x, clientY: y }) => {
		const last = fingers.get(pointerId);
		if (!last || fingers.size > 2) return;
		const before = span();
		fingers.set(pointerId, { x, y });
		const now = span();
		travelled += Math.hypot(x - last.x, y - last.y);
		at = { ...at, x: at.x + now.x - before.x, y: at.y + now.y - before.y };
		zoom(now.far / before.far, now.x, now.y);
	});
	const lift = ({ type, pointerId, clientX, clientY }: PointerEvent) => {
		const isPress = type === 'pointerup' && fingers.size === 1 && travelled <= 6;
		fingers.delete(pointerId);
		if (fingers.size === 0) board.classList.remove('moves');
		const screen = document
			.elementsFromPoint(clientX, clientY)
			.find((element) => placeOf.has(element));
		const place = screen && placeOf.get(screen);
		if (isPress && place) show(place, 12);
	};
	board.addEventListener('pointerup', lift);
	board.addEventListener('pointercancel', lift);
	board.addEventListener(
		'wheel',
		(event) => {
			event.preventDefault();
			const { ctrlKey, metaKey, deltaX, deltaY, clientX, clientY } = event;
			if (ctrlKey || metaKey) return zoom(Math.exp(-deltaY / 120), clientX, clientY);
			at = { ...at, x: at.x - deltaX, y: at.y - deltaY };
			draw();
		},
		{ passive: false }
	);

	const showAll = () => show(whole);
	find('in').onclick = () => zoom(STEP);
	find('out').onclick = () => zoom(1 / STEP);
	find('all').onclick = showAll;
	toggle.onclick = () => {
		look = look === 'dark' ? 'light' : 'dark';
		paint();
	};
	addEventListener('keydown', ({ key }) => key === 'Escape' && showAll());
	const begin = () => {
		if (!isTall) return showAll();
		at = { scale: (innerWidth - 32) / whole.width, x: 16, y: 16 };
		draw();
	};
	addEventListener('resize', begin);
	paint();
	begin();
};
