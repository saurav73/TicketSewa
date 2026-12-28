/**
 * Backend API client: thin fetch wrapper over /api with JWT auth headers,
 * NPR/date formatters, and SSE subscription for live seat counts.
 * Routes requests to demoApi in demo mode (Vercel static build without a
 * Java backend configured). Set VITE_API_URL to point at a real backend.
 */
import { demoApi } from './demoApi';

// Auto demo-mode: when no API URL is configured (e.g. the static Vercel build),
// the app runs fully in-browser via demoApi. Set VITE_API_URL to point at a
// real backend, or force demo with VITE_DEMO_MODE=true.
const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
/** True when the app runs without a real backend (no VITE_API_URL, or VITE_DEMO_MODE=true); API calls are then served in-browser by demoApi. */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true' || !API_URL;
const BASE = API_URL || 'http://localhost:8080';
/** Base URL for backend requests (the configured API URL, or the local dev backend). */
export const apiBase = BASE;

/**
 * Calls the backend (or demoApi in demo mode).
 * @param {string} path - API path, e.g. '/api/events'.
 * @param {object} [opts] - { method, body, auth } (defaults: GET, no body, JWT attached).
 * @returns {Promise<any>} Parsed JSON (or text for non-JSON responses); null on 204.
 * @throws {Error} With the backend's error message, or `Request failed (<status>)`;
 *   the HTTP status is attached as `error.status` (as the demo mirror already does).
 */
export async function api(path, { method = 'GET', body, auth = true } = {}) {
  if (DEMO_MODE) {
    return demoApi(path, { method, body }); // throws on error, same contract
  }
  const headers = { 'Content-Type': 'application/json' };
  if (auth) {
    const token = localStorage.getItem('ts_token');
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  // Read the body once as text and parse it ourselves: res.json() on an
  // empty body (a void endpoint answering 200 with a JSON content type,
  // a proxy stripping the body) threw a bare SyntaxError with no
  // .status, so callers that branch on error.status (auth token
  // cleanup) or show error.message got "Unexpected end of JSON input"
  // instead of the documented contract.
  const text = await res.text();
  let data = null;
  let parsed = false;
  if (text) {
    try { data = JSON.parse(text); parsed = true; } catch { /* non-JSON body: handled below */ }
  }
  if (!res.ok) {
    const msg = data && typeof data.error === 'string' && data.error
      ? data.error : `Request failed (${res.status})`;
    const e = new Error(msg);
    e.status = res.status;
    throw e;
  }
  if (res.status === 204 || !text) return null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    if (!parsed) {
      const e = new Error(`Request failed (${res.status})`);
      e.status = res.status;
      throw e;
    }
    return data;
  }
  return text;
}

/**
 * Subscribes to live seat-count updates for an event via SSE.
 * @param {number|string} eventId - Event to watch.
 * @param {(msg: object) => void} onMsg - Called with each seat update (an empty object once in demo mode).
 * @returns {() => void} Unsubscribe function that closes the stream.
 */
export function sseSubscribe(eventId, onMsg) {
  if (DEMO_MODE) {
    const t = setTimeout(() => onMsg({}), 500);
    return () => clearTimeout(t);
  }
  const es = new EventSource(BASE + '/api/events/' + eventId + '/seats/stream');
  es.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch { /* ignore */ } };
  return () => es.close();
}

/** Formats an amount as Nepalese rupees, e.g. 'Rs. 1,500'. */
export const fmtNpr = (n) => 'Rs. ' + Number(n).toLocaleString('en-IN');

/** Formats an ISO date as e.g. '16 Nov 2026, 07:11'. */
export const fmtDate = (iso) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
