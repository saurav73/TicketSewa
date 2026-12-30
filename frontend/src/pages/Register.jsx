/**
 * Sign-up page: name, email, password and role registration via the auth
 * context; self-admin-registration is rejected by the backend.
 */
import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../auth';

export default function Register() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('ATTENDEE');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { register } = useAuth();
  const nav = useNavigate();

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try { await register(name, email, password, role); nav('/'); }
    catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <>
      <h1>Sign up</h1>
      <form className="form" onSubmit={submit}>
        {error && <div className="alert error" role="alert">{error}</div>}
        <label>Name<input maxLength={255} value={name} onChange={e => setName(e.target.value)} autoComplete="name" required /></label>
        <label>Email<input maxLength={255} value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" required /></label>
        <label>Password (min 6)<input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="new-password" minLength={6} required /></label>
        <label>I want to…
          <select value={role} onChange={e => setRole(e.target.value)}>
            <option value="ATTENDEE">Buy tickets</option>
            <option value="ORGANIZER">Organize events</option>
          </select>
        </label>
        <button className="btn" type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
      <p className="muted mt">Have an account? <Link to="/login" style={{ textDecoration: 'underline' }}>Login</Link></p>
    </>
  );
}
