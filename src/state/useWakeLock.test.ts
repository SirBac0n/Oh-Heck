import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useWakeLock } from './useWakeLock';

function mockWakeLock(request: () => Promise<WakeLockSentinel>) {
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  // @ts-expect-error -- removing the test double
  delete navigator.wakeLock;
});

describe('useWakeLock', () => {
  it('does nothing when unsupported or inactive', () => {
    expect(() => renderHook(() => useWakeLock(true))).not.toThrow();
    const request = vi.fn();
    mockWakeLock(request);
    renderHook(() => useWakeLock(false));
    expect(request).not.toHaveBeenCalled();
  });

  it('holds a lock while active, re-requests when visible again, and releases on unmount', async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release } as unknown as WakeLockSentinel));
    mockWakeLock(request);
    const { unmount } = renderHook(() => useWakeLock(true));
    await flush();
    expect(request).toHaveBeenCalledWith('screen');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
    await flush();
    unmount();
    expect(release).toHaveBeenCalled();
  });

  it('releases a lock that arrives after unmount, and tolerates refusal', async () => {
    const release = vi.fn(() => Promise.resolve());
    let resolve!: (s: WakeLockSentinel) => void;
    mockWakeLock(() => new Promise((r) => (resolve = r)));
    const { unmount } = renderHook(() => useWakeLock(true));
    unmount();
    resolve({ release } as unknown as WakeLockSentinel);
    await flush();
    expect(release).toHaveBeenCalled();

    mockWakeLock(() => Promise.reject(new Error('denied')));
    renderHook(() => useWakeLock(true));
    await flush();
  });

  it('ignores becoming hidden', async () => {
    const request = vi.fn(() => Promise.resolve({ release: vi.fn() } as unknown as WakeLockSentinel));
    mockWakeLock(request);
    renderHook(() => useWakeLock(true));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
});
