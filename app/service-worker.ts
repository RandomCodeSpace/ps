// Registers public/sw.js so the Home Screen app opens without a connection.
// Dev builds have no version and no hashed assets, so they stay unregistered.
export async function registerServiceWorker(version: string): Promise<void> {
  if (!version || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register(
      `/sw.js?v=${encodeURIComponent(version)}`,
    );
    await navigator.serviceWorker.ready;
    // The newest worker owns the current build's cache.
    const worker =
      registration.installing ?? registration.waiting ?? registration.active;
    worker?.postMessage({
      precache: performance
        .getEntriesByType('resource')
        .map((entry) => entry.name),
    });
  } catch {
    // Offline launch is optional; the app works online without it.
  }
}

// For sign-out: the cached Today document names the account.
export async function clearServiceWorkerCaches(): Promise<void> {
  if (!('caches' in window)) return;
  const keys = await caches.keys();
  await Promise.all(keys.map((key) => caches.delete(key)));
}
