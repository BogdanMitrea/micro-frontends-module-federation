import { useState } from 'react';
import { createApi } from './api.js';

const api = createApi(null);

export default function AuthDialog({ onClose, onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = mode === 'login' ? { email: form.email, password: form.password } : form;
      onAuthenticated(await api(`/api/auth/${mode}`, { method: 'POST', body }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal__card auth" onSubmit={submit}>
        <h2 className="auth__title">{mode === 'login' ? 'Sign in to your account' : 'Create an adopter account'}</h2>
        <div className="tabs">
          <button type="button" className={mode === 'login' ? 'tab tab--active' : 'tab'} onClick={() => setMode('login')}>Log in</button>
          <button type="button" className={mode === 'register' ? 'tab tab--active' : 'tab'} onClick={() => setMode('register')}>Create account</button>
        </div>

        {mode === 'register' && (
          <label className="field">
            <span>Name</span>
            <input value={form.name} onChange={set('name')} required minLength={2} autoComplete="name" />
          </label>
        )}
        <label className="field">
          <span>Email</span>
          <input type="email" value={form.email} onChange={set('email')} required autoComplete="email" />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={form.password}
            onChange={set('password')}
            required
            minLength={mode === 'register' ? 8 : undefined}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
        </label>

        {error && <div className="form-error">{error}</div>}

        <button className="btn btn--block" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create adopter account'}
        </button>
        <button type="button" className="btn btn--ghost btn--block" onClick={onClose}>Cancel</button>
      </form>
    </div>
  );
}
