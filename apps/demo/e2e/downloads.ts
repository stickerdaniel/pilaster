import { Confirm } from '../src/bookings/Bookings.ts';

const href = sessionStorage.getItem('href') ?? '';
Object.assign(Confirm, { downloads: () => ({ href, name: 'booking.ics' }) });
await import('../src/main.ts');
