/**
 * My tickets page: lists the signed-in user's tickets with scannable QR
 * codes for gate check-in.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, DEMO_MODE, apiBase, fmtDate } from '../api';
import { demoQrDataUrl } from '../demoApi';
import { gradFor } from '../art';

export default function MyTickets() {
  const [tickets, setTickets] = useState([]);
  const [qr, setQr] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const blobUrls = useRef([]);

  useEffect(() => {
    api('/api/tickets/mine').then(setTickets).catch(e => setError(e.message)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    tickets.forEach(async (t) => {
      if (qr[t.id]) return;
      if (DEMO_MODE) {
        setQr(prev => ({ ...prev, [t.id]: 'loading' }));
        try {
          const url = await demoQrDataUrl(t.code);
          setQr(prev => ({ ...prev, [t.id]: url }));
        } catch {
          // Same fallback as the backend QR fetch below: without this a
          // failed demo QR stayed on 'Generating QR…' forever.
          setQr(prev => ({ ...prev, [t.id]: 'failed' }));
        }
      } else {
        try {
          const token = localStorage.getItem('ts_token');
          const res = await fetch(`${apiBase}/api/tickets/${t.id}/qr`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (!res.ok) throw new Error(`QR request failed (${res.status})`);
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          blobUrls.current.push(url);
          setQr(prev => ({ ...prev, [t.id]: url }));
        } catch {
          setQr(prev => ({ ...prev, [t.id]: 'failed' }));
        }
      }
    });
  }, [tickets]);

  // Blob URLs keep the QR image alive until revoked; release them when
  // leaving the page instead of leaking one per ticket per visit.
  useEffect(() => () => blobUrls.current.forEach(u => URL.revokeObjectURL(u)), []);

  if (loading) return <p className="muted">Loading tickets…</p>;

  return (
    <>
      <h1>My Tickets</h1>
      {error && <div className="alert error" role="alert">Could not load your tickets: {error}</div>}
      {tickets.length === 0 ? (error ? null : <p className="muted">No tickets yet. <Link to="/" style={{ textDecoration: 'underline' }}>Find an event</Link>.</p>) :
        <div className="grid">
          {tickets.map(t => (
            <div className="pass" key={t.id}>
              <div className="stub">
                {qr[t.id] && qr[t.id] !== 'loading' && qr[t.id] !== 'failed'
                  ? <img src={qr[t.id]} alt={`QR for ${t.code}`} />
                  : <div className="muted" style={{ fontSize: 13 }}>{qr[t.id] === 'failed' ? 'QR unavailable — use the code below' : 'Generating QR…'}</div>}
                <div className="code">{t.code}</div>
              </div>
              <div className="info">
                <div style={{ height: 6, borderRadius: 4, background: gradFor(t.id), marginBottom: 12 }} />
                <h3>{t.eventTitle}</h3>
                <p className="meta">{t.tierName} · {t.venue}, {t.city}</p>
                <p className="meta">{fmtDate(t.startsAt)}</p>
                <span className={`badge ${t.status}`}>{t.status}</span>
              </div>
            </div>
          ))}
        </div>}
      <p className="demo-note mt">Show the QR at the gate — the organizer scans it to check you in.</p>
    </>
  );
}
