import { Repairs } from '../src/repairs/Repairs.ts';

Object.assign(Repairs.update, { shape: sessionStorage.getItem('shape') });
await import('../src/main.ts');
