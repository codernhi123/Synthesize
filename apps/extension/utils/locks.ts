// Web Locks are shared by every context of the extension (service worker, side
// panel, popup, chat tabs), so they serialize work across all of them.

/** Runs `task` while holding the lock `name`, waiting for it if needed. */
export function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  return navigator.locks.request(name, () => task()) as Promise<T>
}

/** Runs `task` only if the lock is free right now; otherwise resolves to null. */
export function withLockIfAvailable<T>(
  name: string,
  task: () => Promise<T>
): Promise<T | null> {
  return navigator.locks.request(name, { ifAvailable: true }, (lock) =>
    lock ? task() : null
  ) as Promise<T | null>
}
