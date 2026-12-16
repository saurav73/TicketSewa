/**
 * Payment-failed landing: receives the eSewa failure/cancel redirect,
 * releases the held seats, and shows the failure state.
 */
import { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { api } from '../api';

/** eSewa redirects here when the buyer cancels/fails — release held seats. */
export default function PaymentFailed() {
  const [params] = useSearchParams();
  const [done, setDone] = useState(false);
  const [releaseFailed, setReleaseFailed] = useState(false);

  useEffect(() => {
    const oid = params.get('pid') || params.get('oid');
    if (oid) {
      api('/api/payments/failed', { method: 'POST', body: { oid } })
        .catch(() => setReleaseFailed(true))
        .finally(() => setDone(true));
    } else {
      // No order id in the redirect: nothing to release from here.
      setReleaseFailed(true);
      setDone(true);
    }
  }, []);

  return (
    <>
      <h1>Payment didn't go through</h1>
      {done && (releaseFailed
        ? <div className="alert error" role="alert">The payment was cancelled or failed and no money was taken. We could not confirm the seat release just now — any held seats are released automatically when the 30-minute hold expires.</div>
        : <div className="alert error" role="alert">The payment was cancelled or failed. Your held seats were released — no money was taken.</div>)}
      <p><Link to="/" style={{ textDecoration: 'underline' }}>Back to events</Link></p>
    </>
  );
}
