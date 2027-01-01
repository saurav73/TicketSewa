/**
 * Event card component: date badge, location/time icons, and deterministic
 * gradient artwork for event listings. Also exports the dateBadge and icon
 * helpers reused by the page components.
 */
import { Link } from 'react-router-dom';
import { fmtNpr } from '../api';
import { gradFor } from '../art';

/**
 * Splits an ISO date into the parts the event card shows.
 * @param {string} iso - ISO date string.
 * @returns {{day: number, mon: string, full: string}} Day number, short month, and full 'Mon, 16 Nov, 07:11' label.
 */
export function dateBadge(iso) {
  const d = new Date(iso);
  return {
    day: d.getDate(),
    mon: d.toLocaleString('en-GB', { month: 'short' }),
    full: d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  };
}

/** 13px map-pin SVG icon (location). */
export function PinIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
  );
}

/** 13px clock SVG icon (time). */
export function ClockIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
  );
}

/**
 * Event listing card: links to the event detail page and shows the photo (or
 * deterministic gradient), date badge, category, venue/city, time, the lowest
 * tier price, attendee count, and a 'Sold out' flag when every tier is empty.
 * @param {{e: object}} props - The event object with tiers, startsAt, venue, city and attending.
 */
export default function EventCard({ e }) {
  // An event with no tiers yet would price at Math.min() === Infinity
  // and read as sold out (every() on an empty list is true).
  const from = e.tiers.length ? Math.min(...e.tiers.map(t => t.priceNpr)) : null;
  const b = dateBadge(e.startsAt);
  const soldOut = e.tiers.length > 0 && e.tiers.every(t => t.remaining === 0);
  return (
    <Link to={`/events/${e.id}`} className="ev-card">
      <div className="ev-media">
        {e.image || e.bannerUrl
          ? <img src={e.image || e.bannerUrl} alt={e.title} loading="lazy" />
          : <div className="ev-grad" style={{ background: gradFor(e.id) }} />}
        <span className="ev-date"><b>{b.day}</b><i>{b.mon}</i></span>
        {e.category && <span className="ev-cat">{e.category}</span>}
        {soldOut && <span className="ev-soldout">Sold out</span>}
      </div>
      <div className="ev-body">
        <h3>{e.title}</h3>
        <p className="ev-meta"><PinIcon /> {e.venue} · {e.city}</p>
        <p className="ev-meta"><ClockIcon /> {b.full}</p>
        <div className="ev-foot">
          <span className="ev-from">{from === null ? 'Tickets soon' : `From ${fmtNpr(from)}`}</span>
          {e.attending > 0 && <span className="ev-going">{e.attending.toLocaleString('en-IN')} going</span>}
        </div>
      </div>
    </Link>
  );
}
