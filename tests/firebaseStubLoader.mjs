import { registerHooks } from 'node:module';

// Stub de src/firebase/config.js únicamente para pruebas unitarias en Node.js
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.endsWith('/firebase/config') ||
      specifier.endsWith('/firebase/config.js') ||
      (context.parentURL?.includes('/src/firebase/') && (specifier === './config.js' || specifier === './config'))
    ) {
      return { shortCircuit: true, url: 'mock:firebase-config' };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock:firebase-config') {
      return {
        shortCircuit: true,
        format: 'module',
        source: 'export const app = {}; export const db = {}; export const auth = {}; export const storage = {};',
      };
    }
    return nextLoad(url, context);
  },
});
