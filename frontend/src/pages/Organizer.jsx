/**
 * Organizer dashboard: event creation and publishing, per-event sales
 * stats, and the manual QR check-in box for gate scanning.
 */
import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api, fmtNpr, fmtDate } from '../api';
import { useAuth } from '../auth';

function CheckinBox() {
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const scan = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(''); setResult(null);
    try {
      const r = await api('/api/checkin', { method: 'POST', body: { code } });
      setResult(r);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="card mt">
      <h3 style={{ marginTop: 0 }}>Gate check-in</h3>
      <p className="muted">Type or scan a ticket code. A ticket can only be admitted once.</p>
      <form onSubmit={scan} className="row">
        <input value={code} onChange={e => setCode(e.target.value)} placeholder="TS-XXXXXXXX" aria-label="Ticket code" autoComplete="off" required
          style={{ padding: 10, borderRadius: 8, border: '1px solid var(--line)', fontSize: 16, textTransform: 'uppercase', width: 220 }} />
        <button className="btn" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Check in'}</button>
      </form>
      {error && <div className="alert error" role="alert">{error}</div>}
      {result && (
        <div className={`checkin-result ${result.status}`} role="status">
          <h3>{result.status === 'ADMITTED' ? 'Admitted'
            : result.status === 'ALREADY_USED' ? 'Already used'
            : result.status === 'CANCELLED' ? 'Event cancelled'
            : result.status === 'REFUNDED' ? 'Refunded' : 'Not valid'} — {result.code}</h3>
          <p style={{ margin: 0 }}>{result.holderName} · {result.tierName} · {result.eventTitle}</p>
          <p className="muted" style={{ margin: '6px 0 0' }}>{result.message}</p>
        </div>
      )}
    </div>
  );
}

function CreateEvent({ onCreated }) {
  const [f, setF] = useState({ title: '', description: '', venue: '', city: '', startsAt: '', endsAt: '' });
  const [tiers, setTiers] = useState([{ name: 'General', priceNpr: 1000, quantity: 200 }]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // The backend rejects a start time in the past, but the picker let
  // organizers choose one and only learn after submitting the whole
  // form. Floor the picker at the next minute, in local time (a
  // toISOString() value would be UTC and shift the floor by the offset).
  const pad = (n) => String(n).padStart(2, '0');
  const soon = new Date(Date.now() + 60_000);
  const minStart = `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T${pad(soon.getHours())}:${pad(soon.getMinutes())}`;

  const set = (k, v) => setF({ ...f, [k]: v });
  const setTier = (i, k, v) => setTiers(tiers.map((t, j) => j === i ? { ...t, [k]: v } : t));

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/organizer/events', {
        method: 'POST',
        body: { ...f, tiers: tiers.map(t => ({ ...t, priceNpr: Number(t.priceNpr), quantity: Number(t.quantity) })) }
      });
      onCreated();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  return (
    <form className="form" onSubmit={submit} style={{ maxWidth: 640 }}>
      {error && <div className="alert error" role="alert">{error}</div>}
      <label>Title<input maxLength={255} value={f.title} onChange={e => set('title', e.target.value)} required /></label>
      <label>Description<textarea maxLength={10000} value={f.description} onChange={e => set('description', e.target.value)} /></label>
      <div className="row">
        <label style={{ flex: 1 }}>Venue<input maxLength={255} value={f.venue} onChange={e => set('venue', e.target.value)} required /></label>
        <label style={{ flex: 1 }}>City<input maxLength={255} value={f.city} onChange={e => set('city', e.target.value)} required /></label>
      </div>
      <div className="row">
        <label style={{ flex: 1 }}>Starts at<input type="datetime-local" min={minStart} value={f.startsAt} onChange={e => set('startsAt', e.target.value)} required /></label>
        <label style={{ flex: 1 }}>Ends at<input type="datetime-local" value={f.endsAt} min={f.startsAt || undefined} onChange={e => set('endsAt', e.target.value)} /></label>
      </div>
      <h4>Ticket tiers</h4>
      {tiers.map((t, i) => (
        <div className="row" key={i}>
          <input placeholder="Name" aria-label={`Tier ${i + 1} name`} maxLength={255} required value={t.name} onChange={e => setTier(i, 'name', e.target.value)}
            style={{ padding: 10, borderRadius: 8, border: '1px solid var(--line)', flex: 2 }} />
          <input placeholder="Price (Rs)" aria-label={`Tier ${i + 1} price in rupees`} type="number" min="0" max="100000000" step="1" required value={t.priceNpr} onChange={e => setTier(i, 'priceNpr', e.target.value)}
            style={{ padding: 10, borderRadius: 8, border: '1px solid var(--line)', flex: 1 }} />
          <input placeholder="Qty" aria-label={`Tier ${i + 1} quantity`} type="number" min="1" max="1000000" step="1" required value={t.quantity} onChange={e => setTier(i, 'quantity', e.target.value)}
            style={{ padding: 10, borderRadius: 8, border: '1px solid var(--line)', flex: 1 }} />
          {tiers.length > 1 && <button type="button" className="btn ghost" onClick={() => setTiers(tiers.filter((_, j) => j !== i))} aria-label={`Remove tier ${i + 1}`}>✕</button>}
        </div>
      ))}
      <div><button type="button" className="btn ghost" onClick={() => setTiers([...tiers, { name: '', priceNpr: 500, quantity: 100 }])}>+ Add tier</button></div>
      <button className="btn" type="submit" disabled={busy}>{busy ? 'Publishing…' : 'Publish event'}</button>
    </form>
  );
}

export default function Organizer() {
  const { user, loading, isOrganizer } = useAuth();
  const nav = useNavigate();
  const [tab, setTab] = useState('events');
  const [events, setEvents] = useState([]);
  const [error, setError] = useState('');
  const [cancellingId, setCancellingId] = useState(null);

  const load = () => api('/api/organizer/events').then(e => { setEvents(e); setError(''); }).catch(err => setError(err.message));
  useEffect(() => {
    // Logged-out visitors (e.g. from the home page's "Start selling"
    // button) go to login instead of silently bouncing back home.
    if (!loading && !user) nav('/login');
    if (isOrganizer) load();
  }, [loading, user, isOrganizer]);

  if (loading || !user) return <p className="muted">Loading…</p>;
  if (!isOrganizer) return (
    <>
      <h1>Organizer dashboard</h1>
      <div className="alert error" role="alert">This account is set up for buying tickets, not organizing events.</div>
      <p className="muted">To sell tickets, log out and sign up with an organizer account. Or <Link to="/" style={{ textDecoration: 'underline' }}>browse events</Link>.</p>
    </>
  );

  return (
    <>
      <h1>Organizer dashboard</h1>
      <div className="tabs">
        <button type="button" className={tab === 'events' ? 'active' : ''} aria-pressed={tab === 'events'} onClick={() => setTab('events')}>My events</button>
        <button type="button" className={tab === 'create' ? 'active' : ''} aria-pressed={tab === 'create'} onClick={() => setTab('create')}>Create event</button>
        <button type="button" className={tab === 'checkin' ? 'active' : ''} aria-pressed={tab === 'checkin'} onClick={() => setTab('checkin')}>Check-in</button>
      </div>

      {tab === 'create' && <CreateEvent onCreated={() => { load(); setTab('events'); }} />}

      {tab === 'events' && error && <div className="alert error" role="alert">Could not load your events: {error}</div>}
      {tab === 'events' && (
        events.length === 0 ? (error ? null : <p className="muted">No events yet — create your first one.</p>) :
        <div className="grid">
          {events.map(e => {
            const sold = e.tiers.reduce((s, t) => s + t.quantitySold, 0);
            const revenue = e.tiers.reduce((s, t) => s + t.quantitySold * t.priceNpr, 0);
            return (
              <div className="card" key={e.id}>
                <h3 style={{ margin: '0 0 6px' }}>{e.title}</h3>
                <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>{fmtDate(e.startsAt)} · {e.city}</p>
                <table className="data">
                  <thead><tr><th>Tier</th><th>Price</th><th>Sold</th></tr></thead>
                  <tbody>
                    {e.tiers.map(t => <tr key={t.id}><td>{t.name}</td><td>{fmtNpr(t.priceNpr)}</td><td>{t.quantitySold}/{t.quantityTotal}</td></tr>)}
                  </tbody>
                </table>
                <p className="mt"><b>{sold}</b> tickets · <b>{fmtNpr(revenue)}</b> revenue · <span className={`badge ${e.status}`}>{e.status}</span></p>
                {e.status === 'PUBLISHED' &&
                  <button type="button" className="btn danger" disabled={cancellingId !== null} onClick={async () => {
                    if (cancellingId !== null) return;
                    if (confirm('Cancel this event?')) {
                      setCancellingId(e.id);
                      try {
                        await api(`/api/organizer/events/${e.id}/cancel`, { method: 'POST' });
                        load();
                      } catch (err) { setError(err.message); }
                      finally { setCancellingId(null); }
                    }
                  }}>{cancellingId === e.id ? 'Cancelling…' : 'Cancel event'}</button>}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'checkin' && <CheckinBox />}
    </>
  );
}
