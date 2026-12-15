export function setSafeTimeout(callback, delay, ...args) {
  return globalThis.setTimeout(() => {
    const report = error => console.warn('Game timer failed:', { errorClass: error?.code || error?.name || 'Error' });
    try { Promise.resolve(callback(...args)).catch(report); }
    catch (error) { report(error); }
  }, delay);
}
