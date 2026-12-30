import { Confirm } from '../src/bookings/Bookings.ts';

const href = sessionStorage.getItem('href') ?? '';
const name = sessionStorage.getItem('name') ?? 'booking.ics';
Object.assign(Confirm, { downloads: () => ({ href, name }) });
await import('../src/main.ts');
