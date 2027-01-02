import './bar.ts';

const { BASE_URL } = import.meta.env;

if (`${location.pathname}/`.startsWith(BASE_URL)) await import('./shop.ts');
else location.replace(BASE_URL);
