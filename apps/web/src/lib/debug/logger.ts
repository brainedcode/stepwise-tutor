export const debugLog = (...args: unknown[]) => {
  if (import.meta.env.DEV) {
    // Keep verbose diagnostics in developer console only.
    console.debug('[tutor-debug]', ...args);
  }
};
