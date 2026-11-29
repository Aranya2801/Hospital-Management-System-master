import { useEffect, useState } from 'react';
import { api } from '../api';
import { can, useAuth } from '../auth';

const empty = { firstName: '', lastName: '', dob: '', sex: 'F', phone: '', email: '', bloodGroup: '', smsOptIn: true };

function age(dob) {
  return Math.floor((Date.now() - new Date(dob)) / (365.25 * 864e5));
}

export function PatientForm({ onSaved }) {
  const [f, setF] = useState(empty);
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function submit(e) {
    e.preventDefault();
    setErr(null);
    const body = { ...f, email: f.email || null, bloodGroup: f.bloodGroup || null };
    try {
      const p = await api.post('/patients', body);
      setF(empty);
      onSaved(p);
    } catch (ex) {
      setErr(ex);
    }
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h3>Register patient</h3>
      <div className="row">
        <label>First name<input value={f.firstName} onChange={set('firstName')} required /></label>
        <label>Last name<input value={f.lastName} onChange={set('lastName')} required /></label>
      </div>
      <div className="row">
        <label>Date of birth<input type="date" value={f.dob} onChange={set('dob')} required /></label>
        <label>
          Sex
          <select value={f.sex} onChange={set('sex')}>
            <option value="F">Female</option>
            <option value="M">Male</option>
            <option value="O">Other</option>
          </select>
        </label>
        <label>
          Blood group
          <select value={f.bloodGroup} onChange={set('bloodGroup')}>
            <option value="">—</option>
            {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row">
        <label>Phone<input value={f.phone} onChange={set('phone')} placeholder="98XXXXXXXX" required /></label>
        <label>Email<input type="email" value={f.email} onChange={set('email')} /></label>
      </div>
      <label className="check">
        <input type="checkbox" checked={f.smsOptIn} onChange={set('smsOptIn')} /> Send SMS reminders
      </label>
      {err && (
        <div className="error">
          {err.message}
          {err.details?.mrn && <> — existing MRN {err.details.mrn}</>}
          {Array.isArray(err.details) && (
            <ul>
              {err.details.map((d, i) => (
                <li key={i}>{d.path ? `${d.path}: ${d.message}` : String(d)}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <button>Register</button>
    </form>
  );
}

export default function Patients() {
  const { user } = useAuth();
  const [q, setQ] = useState('');
  const [data, setData] = useState({ data: [], total: 0 });
  const [showForm, setShowForm] = useState(false);

  const load = (query = q) => api.get(`/patients?q=${encodeURIComponent(query)}&limit=50`).then(setData);

  useEffect(() => {
    const t = setTimeout(() => load(q), 250); // small debounce on typing
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <>
      <div className="toolbar">
        <h2>Patients</h2>
        <input className="search" placeholder="Search name, phone or MRN" value={q} onChange={(e) => setQ(e.target.value)} />
        {can(user, 'receptionist', 'nurse', 'doctor') && (
          <button onClick={() => setShowForm((s) => !s)}>{showForm ? 'Close' : '+ New patient'}</button>
        )}
      </div>
      {showForm && (
        <PatientForm
          onSaved={() => {
            setShowForm(false);
            load();
          }}
        />
      )}
      <table>
        <thead>
          <tr>
            <th>MRN</th>
            <th>Name</th>
            <th>Age / Sex</th>
            <th>Phone</th>
            <th>Blood</th>
          </tr>
        </thead>
        <tbody>
          {data.data.map((p) => (
            <tr key={p.id}>
              <td className="mono">{p.mrn}</td>
              <td>{p.firstName} {p.lastName}</td>
              <td>{age(p.dob)} / {p.sex}</td>
              <td>{p.phone}</td>
              <td>{p.bloodGroup || '—'}</td>
            </tr>
          ))}
          {!data.data.length && (
            <tr>
              <td colSpan="5" className="muted">No patients found</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="muted small">{data.total} total</p>
    </>
  );
}
