/**
 * Payment-success landing: receives the eSewa success redirect
 * (?oid=&amt=&refId=) and runs server-side verification before showing
 * the issued tickets.
 */
import { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { api } from '../api';

/** eSewa redirects here with ?oid=&amt=&refId= — we verify server-side. */
export default function PaymentSuccess() {
  const [params] = useSearchParams();
  const [state, setState] = useState('verifying');
  const [error, setError] = useState('');

  const oid = params.get('oid'), amt = params.get('amt'), refId = params.get('refId');
  useEffect(() => {
    // Depend on the redirect params and ignore stale responses (the
    // EventDetail/Checkout pattern): with [] deps a changed query string
    // reused the component and kept showing the previous payment's
    // verdict, and a slow earlier verify could overwrite the newer one.
    let live = true;
    setState('verifying');
    setError('');
    if (!oid || !amt || !refId) { setState('error'); setError('Missing payment parameters.'); return; }
    api('/api/payments/verify', { method: 'POST', body: { oid, amt, refId } })
      .then(() => { if (live) setState('ok'); })
      .catch(e => { if (live) { setState('error'); setError(e.message); } });
    return () => { live = false; };
  }, [oid, amt, refId]);

  return (
    <>
      <h1>Payment</h1>
      {state === 'verifying' && <p className="muted" role="status">Verifying payment with eSewa…</p>}
      {state === 'ok' && (
        <div className="alert ok" role="status">Payment verified and tickets issued! <Link to="/tickets" style={{ textDecoration: 'underline', fontWeight: 700 }}>View my tickets</Link></div>
      )}
      {state === 'error' && (
        <>
          <div className="alert error" role="alert">Verification failed: {error}</div>
          <p className="muted">If money left your eSewa account, your tickets may still appear under <Link to="/tickets" style={{ textDecoration: 'underline' }}>My Tickets</Link>. Otherwise, <Link to="/" style={{ textDecoration: 'underline' }}>back to events</Link>.</p>
        </>
      )}
    </>
  );
}
