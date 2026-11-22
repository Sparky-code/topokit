// Shared fixtures, matching route's test/core.test.js.
export const T0 = Date.UTC(2026, 9, 31, 8, 30, 0);
export const min = (n: number) => T0 + n * 60000;
/** A straight line heading north from London; 0.009 degrees of latitude is about 1 km. */
export const north = (km: number): [number, number] => [51.5 + km * 0.008993, -0.12];
