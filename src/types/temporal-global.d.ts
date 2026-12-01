// Node 26 provides the Temporal global at runtime, but TypeScript doesn't
// ship its type declarations yet. This borrows them from the polyfill
// package (a dev-only dependency, used for types only) without bundling
// the polyfill itself into the app.
declare global {
  const Temporal: typeof import('@js-temporal/polyfill').Temporal;
}

export {};
