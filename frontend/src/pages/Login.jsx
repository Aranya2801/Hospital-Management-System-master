import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { BASE_PATH, DEMO } from '../api';

const DEMO_ACCOUNTS = [
  ['Reception', 'reception@medcore.local'],
  ['Doctor', 'nandini@medcore.local'],
  ['Nurse', 'nurse@medcore.local'],
  ['Accounts', 'accounts@medcore.local'],
  ['Admin', 'admin@medcore.local'],
];

export default function Login() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await login(email, password);
      nav('/');
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <h1>
          <img src={`${BASE_PATH}logo.png`} alt="" width="32" height="32" /> MedCore HMS
        </h1>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {err && <p className="error">{err}</p>}
        <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {DEMO ? (
          <div className="demo-accounts">
            <p className="muted small">
              Demo accounts, all with password <code>Medcore@2026</code>. Pick a role:
            </p>
            <div className="row">
              {DEMO_ACCOUNTS.map(([role, mail]) => (
                <button
                  type="button"
                  key={mail}
                  className="small"
                  onClick={() => {
                    setEmail(mail);
                    setPassword('Medcore@2026');
                  }}
                >
                  {role}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="muted small">Dev accounts are created by <code>npm run db:seed</code>.</p>
        )}
      </form>
    </div>
  );
}
