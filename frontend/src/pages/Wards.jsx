import { useEffect, useState } from 'react';
import { api, rupees } from '../api';
import { can, useAuth } from '../auth';

export default function Wards() {
  const { user } = useAuth();
  const [wards, setWards] = useState([]);
  const [err, setErr] = useState('');

  const load = () => api.get('/wards').then(setWards).catch((e) => setErr(e.message));
  useEffect(() => {
    load();
  }, []);

  async function setStatus(bed, status) {
    try {
      await api.patch(`/wards/beds/${bed.id}`, { status });
      load();
    } catch (e) {
      setErr(e.message);
    }
  }

  return (
    <>
      <h2>Wards &amp; beds</h2>
      {err && <p className="error">{err}</p>}
      {wards.map((w) => (
        <section key={w.id} className="card">
          <div className="toolbar">
            <h3>{w.name}</h3>
            <span className="muted small">
              {w.type.replace('_', ' ')} · {rupees(w.dailyRate)}/day · {w.summary.available} free of {w.summary.total}
            </span>
          </div>
          <div className="beds">
            {w.Beds.map((b) => (
              <div key={b.id} className={`bed ${b.status}`}>
                <strong>{b.label}</strong>
                <small>{b.status}</small>
                {can(user, 'nurse') && b.status === 'cleaning' && (
                  <button className="small" onClick={() => setStatus(b, 'available')}>Mark clean</button>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
