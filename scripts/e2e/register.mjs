// `node --import ./register.mjs`: instala hooks.mjs antes do server.js.
import { register } from 'node:module';
register(new URL('./hooks.mjs', import.meta.url));
