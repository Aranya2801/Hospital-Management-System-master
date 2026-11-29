import { useEffect, useState } from 'react';
import { api, rupees } from '../api';
import { useAuth } from '../auth';

function Stat({ label, value, sub }) {
  return (
    <div className="card stat">
      <div className="muted small">{label}</div>
      <div className="big">{value}</div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    api.get('/analytics/dashboard').then(setD).catch((e) => setErr(e.message));
  }, []);

  if (err) return <p className="error">{err}</p>;
  if (!d) return <p className="muted">Loading…</p>;

  const a = d.appointments || {};
  const totalAppts = Object.values(a).reduce((s, n) => s + n, 0);

  return (
    <>
      <h2>Hello, {user.name}</h2>
      <p className="muted">Today ({d.date})</p>
      <div className="grid4">
        <Stat label="Registered patients" value={d.patients} />
        <Stat
          label="Appointments today"
          value={totalAppts}
          sub={`${a.completed || 0} done · ${a.checked_in || 0} waiting · ${a.no_show || 0} no-show`}
        />
        <Stat
          label="Bed occupancy"
          value={`${Math.round(d.beds.occupancy * 100)}%`}
          sub={`${d.beds.occupied || 0} of ${d.beds.total} beds`}
        />
        <Stat label="Collected today" value={rupees(d.revenueToday)} sub={`${rupees(d.outstanding)} outstanding`} />
      </div>
    </>
  );
}
