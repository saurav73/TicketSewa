/**
 * Event detail page: tier selection with live seat counts (SSE), order
 * creation, and related-event cards.
 */
import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api, sseSubscribe, fmtNpr } from '../api';
import { gradFor } from '../art';
import { useAuth } from '../auth';
import EventCard, { dateBadge, PinIcon, ClockIcon } from '../components/EventCard';

function Stepper({ value, max, onChange }) {
  return (
    <div className="stepper">
      <button type="button" aria-label="Decrease quantity" onClick={() => onChange(Math.max(0, value - 1))} disabled={value <= 0}>−</button>
      <span aria-live="polite" aria-label={`Quantity ${value}`}>{value}</span>
      <button type="button" aria-label="Increase quantity" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max}>+</button>
    </div>
  );
}

function Faq({ items }) {
  const [open, setOpen] = useState(-1);
  return (
    <div className="faq">
      {items.map((f, i) => (
        <div key={i} className={'faq-item' + (open === i ? ' open' : '')}>
          <button type="button" className="faq-q" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>
            {f.q}<span className="faq-x" aria-hidden="true">{open === i ? '−' : '+'}</span>
          </button>
          {open === i && <p className="faq-a">{f.a}</p>}
        </div>
      ))}
    </div>
  );
}

export default function EventDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const [event, setEvent] = useState(null);
  const [tiers, setTiers] = useState([]);
  const [qty, setQty] = useState({});
  const [related, setRelated] = useState([]);
  const [error, setError] = useState('');
  const [buying, setBuying] = useState(false);

  useEffect(() => {
    // Navigating from a related-event card reuses this component: clear the
    // previous event/quantities and start at the top instead of showing the
    // old event (with its selected quantities) until the fetch lands.
    setEvent(null);
    setTiers([]);
    setQty({});
    setRelated([]);
    setError('');
    window.scrollTo(0, 0);
    // Ignore responses for a previous id: the reset above clears the old
    // event, but a slow earlier fetch could still land after the new one
    // and overwrite it (the stale-response half of the Checkout fix).
    let live = true;
    api(`/api/events/${id}`, { auth: false }).then(e => {
      if (!live) return;
      setEvent(e);
      setTiers(e.tiers);
    // Surface the real failure: a 404 already carries 'Event not found'
    // from the backend/demo mirror, while offline/500 errors previously
    // also claimed the event did not exist.
    }).catch(e => { if (live) setError(e.message); });

    api('/api/events?size=24', { auth: false })
      .then(p => { if (live) setRelated((p.content || []).filter(e => String(e.id) !== String(id)).slice(0, 3)); })
      .catch(() => {});

    const unsubscribe = sseSubscribe(id, (msg) => {
      if (live && Array.isArray(msg)) setTiers(msg);
    });
    return () => { live = false; unsubscribe(); };
  }, [id]);

  const buy = async (tier) => {
    setError('');
    if (!user) { nav('/login'); return; }
    // Live seat updates can shrink remaining below the picked quantity;
    // never order more than is left (or the 10-per-order cap).
    const q = Math.min(qty[tier.id] || 1, tier.remaining, 10);
    setBuying(true);
    try {
      const order = await api('/api/orders', {
        method: 'POST',
        body: { eventId: Number(id), tierId: tier.id, quantity: q, idempotencyKey: crypto.randomUUID() }
      });
      nav(`/checkout/${order.id}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBuying(false);
    }
  };

  if (!event) return error
    ? <div className="alert error" role="alert">{error}</div>
    : <p className="muted">Loading…</p>;

  const b = dateBadge(event.startsAt);
  // Mirror the backend sale window: cancelled events and events past
  // their end (or start, when no end is set) reject new orders, so do
  // not offer quantity pickers that can only fail at checkout.
  const saleEndsAt = new Date(event.endsAt || event.startsAt);
  const onSale = event.status === 'PUBLISHED' && saleEndsAt > new Date();
  // Description is optional when creating an event, so a blank one (or
  // stray blank lines in it) must not render an empty "About" section.
  const paragraphs = (event.description || '').split('\n\n').filter(p => p.trim());
  const mapUrl = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(event.venue + ' ' + event.city);

  return (
    <>
      {/* ---------- hero ---------- */}
      <section className="detail-hero bleed">
        {event.image || event.bannerUrl
          ? <img className="detail-bg" src={event.image || event.bannerUrl} alt={event.title} />
          : <div className="detail-bg" style={{ background: gradFor(event.id) }} />}
        <div className="hero-shade" />
        <div className="detail-hero-inner">
          <Link to="/" className="back">← All events</Link>
          <div className="chip-row">
            {event.category && <span className="ev-cat">{event.category}</span>}
            {(event.tags || []).slice(0, 3).map(t => <span key={t} className="chip ghost">{t}</span>)}
          </div>
          <h1>{event.title}</h1>
          {event.tagline && <p className="detail-tagline">{event.tagline}</p>}
          <div className="detail-meta">
            <span><ClockIcon /> {b.full}</span>
            <span><PinIcon /> {event.venue} · {event.city}</span>
            {event.attending > 0 && <span className="ev-going">{event.attending.toLocaleString('en-IN')} going</span>}
          </div>
        </div>
      </section>

      <div className="detail-grid">
        {/* ---------- main column ---------- */}
        <div className="detail-main">
          {paragraphs.length > 0 && (
            <section>
              <h2 className="d-h">About this event</h2>
              {paragraphs.map((p, i) => <p key={i} className="d-p">{p}</p>)}
            </section>
          )}

          {event.lineup && event.lineup.length > 0 && (
            <section>
              <h2 className="d-h">Lineup</h2>
              <div className="lineup">
                {event.lineup.map((a, i) => (
                  <div className="lineup-row" key={i}>
                    <span className="avatar">{a.name.split(' ').map(w => w[0]).slice(0, 2).join('')}</span>
                    <div><b>{a.name}</b><span>{a.role}</span></div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {event.schedule && event.schedule.length > 0 && (
            <section>
              <h2 className="d-h">Schedule</h2>
              <div className="timeline">
                {event.schedule.map((s, i) => (
                  <div className="tl-row" key={i}>
                    <span className="tl-time">{s.time}</span>
                    <span className="tl-dot" />
                    <div className="tl-body"><b>{s.title}</b><p>{s.desc}</p></div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <h2 className="d-h">Venue</h2>
            <div className="venue-card">
              <div>
                <b>{event.venue}</b>
                <p className="muted">{event.venueAddress || event.city}</p>
              </div>
              <a className="btn ghost" href={mapUrl} target="_blank" rel="noopener">Open in Maps →</a>
            </div>
          </section>

          <section>
            <h2 className="d-h">Organized by</h2>
            <div className="org-card">
              <span className="avatar lg">{(event.organizerName || 'O')[0]}</span>
              <div>
                <b>{event.organizerName}</b>
                <p className="muted">{event.organizerAbout || 'Verified organizer on TicketSewa.'}</p>
              </div>
            </div>
          </section>

          {event.faq && event.faq.length > 0 && (
            <section>
              <h2 className="d-h">Good to know</h2>
              <Faq items={event.faq} />
            </section>
          )}
        </div>

        {/* ---------- ticket sidebar ---------- */}
        <aside className="detail-side">
          <div className="ticket-box">
            <h3><span className="live-dot" />Get tickets</h3>
            <p className="muted sm">Live availability · prices in NPR</p>
            {!onSale && (
              <div className="alert error" role="alert">
                {event.status === 'CANCELLED' ? 'This event was cancelled.' : 'Ticket sales for this event have ended.'}
              </div>
            )}
            {error && <div className="alert error" role="alert">{error}</div>}
            {tiers.map(t => {
              const q = Math.min(qty[t.id] || 0, t.remaining, 10);
              return (
              <div className="tier2" key={t.id}>
                <div className="tier2-top">
                  <div><b>{t.name}</b>
                    <div className={'left' + (t.remaining <= 10 && t.remaining > 0 ? ' low' : '')}>
                      {t.remaining === 0 ? 'Sold out' : `${t.remaining} of ${t.quantityTotal} left`}
                    </div>
                  </div>
                  <span className="price">{fmtNpr(t.priceNpr)}</span>
                </div>
                {onSale && t.remaining > 0 && (
                  <div className="tier2-buy">
                    <Stepper value={q} max={Math.min(10, t.remaining)}
                      onChange={v => setQty({ ...qty, [t.id]: v })} />
                    <button className="btn sm" disabled={!(q > 0) || buying}
                      onClick={() => buy(t)}>Buy {q > 0 ? `· ${fmtNpr(t.priceNpr * q)}` : ''}</button>
                  </div>
                )}
              </div>
              );
            })}
            <ul className="trust">
              <li>✓ Secure payment via eSewa</li>
              <li>✓ Instant QR tickets</li>
              <li>✓ Free cancellation up to 7 days before</li>
            </ul>
          </div>
        </aside>
      </div>

      {/* ---------- related ---------- */}
      {related.length > 0 && (
        <section className="related">
          <h2 className="d-h">You may also like</h2>
          <div className="ev-grid">{related.map(e => <EventCard key={e.id} e={e} />)}</div>
        </section>
      )}
    </>
  );
}
