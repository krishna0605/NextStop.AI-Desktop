import { vi } from 'vitest';

export const invokeMock = vi.fn();
export const listenMock = vi.fn(async () => vi.fn());
export const convertFileSrcMock = vi.fn((value: string) => value);

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
  convertFileSrc: convertFileSrcMock,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: listenMock,
}));
