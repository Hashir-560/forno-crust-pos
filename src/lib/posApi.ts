import type { PosBridgeAPI } from '../../electron/preload';
import type { ApiResult } from '../types';
import { createBrowserPosApi } from './browserBackend';

declare global {
  interface Window {
    posAPI?: PosBridgeAPI;
  }
}

let browserApiSingleton: PosBridgeAPI | null = null;

export function isElectronRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.posAPI);
}

export function getPosApi(): PosBridgeAPI {
  if (typeof window !== 'undefined' && window.posAPI) {
    return window.posAPI;
  }
  if (!browserApiSingleton) {
    browserApiSingleton = createBrowserPosApi();
  }
  return browserApiSingleton;
}

export async function unwrap<T>(promise: Promise<ApiResult<T>>): Promise<T> {
  const res = await promise;
  if (!res.ok) {
    throw new Error(res.error || 'Operation failed.');
  }
  return res.data as T;
}
