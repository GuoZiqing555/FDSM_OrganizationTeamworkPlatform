
import {guestRoute,tenantLocalStorage,tenantFetch,tenantPathname,tenantPath} from '@/lib/tenant-path';
﻿export type ApiError = Error & { status?: number };

export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = typeof window === 'undefined' ? '' : tenantLocalStorage.getItem('org_token') || '';
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const res = await tenantFetch(`/api/${path.replace(/^\//, '')}`, { ...options, headers, cache: 'no-store' });
  const raw = await res.text();
  let data: any;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!res.ok) {
    const error = new Error(Array.isArray(data?.message) ? data.message.join('；') : data?.message || `请求失败 (${res.status})`) as ApiError;
    error.status = res.status;
    if (res.status === 401 && token && tenantLocalStorage.getItem('org_token')===token && !guestRoute.test(tenantPathname(location.pathname))) {
      tenantLocalStorage.removeItem('org_token');
      location.replace(tenantPath('/login?next='+encodeURIComponent(tenantPathname(location.pathname)+location.search+location.hash)));
    }
    throw error;
  }
  return data as T;
}

export const post = <T = any>(path: string, body: unknown = {}, headers?: HeadersInit,signal?:AbortSignal) => api<T>(path, { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body), headers,signal });
export const patch = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
export const remove = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

export function timeLabel(spec: any): string {
  if (!spec) return '日期待定';
  const date = spec.date?.value || '日期待定';
  const time = spec.time_of_day?.start;
  return time ? `${date} · ${time}` : date;
}

export function eventLabel(event: any, projectName?: string) {
  return event.canonical_name || `${projectName || '项目'} · 未命名线下活动`;
}

