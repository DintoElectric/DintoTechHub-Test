import React, { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useTitle } from '../hooks.js';

// Only follow same-site paths after signing in.
const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');

// Pages that are not part of the Hub's router (the Safety and Drawings apps are their own pages) need a normal
// page load, not a router navigation.
const isOutsideRouter = (n) => /^\/(safety|drawings)(\/|$|\?|#)/.test(n);

export default function Login() {
  useTitle('Sign in');
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user && isOutsideRouter(next)) { window.location.replace(next); return null; }
  if (user) return <Navigate to={next} replace />;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
      if (isOutsideRouter(next)) { window.location.replace(next); return; }
      navigate(next, { replace: true });
    } catch (err) {
      setError(err.message || 'Could not sign in');
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="brand"><b>DINTO</b><span>Electric</span></div>
        <h1>Tech Hub</h1>
        <label className="field">
          <span>Username</span>
          <input className="input" autoComplete="username" autoCapitalize="none" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <div className="notice error" role="alert">{error}</div>}
        <button type="submit" className="btn solid" disabled={busy || !username || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <Link to="/" className="small muted" style={{ textAlign: 'center' }}>Continue without signing in</Link>
      </form>
    </div>
  );
}
