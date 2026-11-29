import { useEffect, useState } from 'react';
import { api, istTime, todayIST } from '../api';
import RiskBadge from '../components/RiskBadge';

const NEXT = {
  scheduled: ['checked_in', 'no_show', 'cancelled'],
  checked_in: ['completed', 'cancelled'],
};
const label = { checked_in: 'Check in', completed: 'Complete', no_show: 'No-show', cancelled: 'Cancel' };

function PatientPicker({ value, onChange }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);

  useEffect(() => {
    if (q.length < 2) return setHits([]);
    const t = setTimeout(() => api.get(`/patients?q=${encodeURIComponent(q)}&limit=8`).then((r) => setHits(r.data)), 200);
    return () => clearTimeout(t);
  }, [q]);

  if (value) {
    return (
      <div className="picked">
        {value.firstName} {value.lastName} <span className="mono muted">{value.mrn}</span>
        <button className="link" onClick={() => onChange(null)}>change</button>
      </div>
    );
  }
  return (
    <div className="picker">
      <input placeholder="Find patient…" value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.length > 0 && (
        <ul>
          {hits.map((p) => (
            <li
              key={p.id}
              onClick={() => {
                setQ('');
                setHits([]);
                onChange(p);
              }}
            >
              {p.firstName} {p.lastName} <span className="muted mono">{p.mrn}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Appointments() {
  const [doctors, setDoctors] = useState([]);
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState(todayIST());
  const [slots, setSlots] = useState([]);
  const [list, setList] = useState([]);
  const [patient, setPatient] = useState(null);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    api.get('/doctors').then((d) => {
      setDoctors(d);
      if (d[0]) setDoctorId(String(d[0].id));
    });
  }, []);

  async function refresh() {
    if (!doctorId) return;
    const [s, l] = await Promise.all([
      api.get(`/doctors/${doctorId}/slots?date=${date}`),
      api.get(`/appointments?doctor=${doctorId}&date=${date}`),
    ]);
    setSlots(s.slots);
    setList(l);
  }

  useEffect(() => {
    refresh().catch((e) => setMsg({ err: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId, date]);

  async function book(slot) {
    if (!patient) return setMsg({ err: 'Pick a patient first' });
    if (slot.state === 'overbookable' && !window.confirm('This slot is already booked by a high-risk patient. Overbook it?')) return;
    try {
      const a = await api.post('/appointments', { PatientId: patient.id, DoctorId: Number(doctorId), start: slot.start });
      setMsg({ ok: `Booked ${istTime(a.start)}${a.isOverbook ? ' (overbook)' : ''}` });
      setPatient(null);
      refresh();
    } catch (e) {
      setMsg({ err: e.message });
    }
  }

  async function move(a, status) {
    try {
      await api.patch(`/appointments/${a.id}/status`, { status });
      refresh();
    } catch (e) {
      setMsg({ err: e.message });
    }
  }

  const now = new Date();

  return (
    <>
      <div className="toolbar">
        <h2>Appointments</h2>
        <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
          {doctors.map((d) => (
            <option key={d.id} value={d.id}>
              {d.User.name} — {d.specialization}
            </option>
          ))}
        </select>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </div>

      <div className="two-col">
        <section className="card">
          <h3>Book</h3>
          <PatientPicker value={patient} onChange={setPatient} />
          {msg && <p className={msg.err ? 'error' : 'ok'}>{msg.err || msg.ok}</p>}
          {slots.length === 0 && <p className="muted">Doctor isn't working this day.</p>}
          <div className="slots">
            {slots.map((s) => {
              const past = new Date(s.start) < now;
              const disabled = past || s.state === 'booked';
              return (
                <button key={s.start} className={`slot ${s.state}`} disabled={disabled} onClick={() => book(s)}>
                  {istTime(s.start)}
                </button>
              );
            })}
          </div>
          <p className="muted small legend">
            <span className="slot free" /> free <span className="slot overbookable" /> can overbook{' '}
            <span className="slot booked" /> full
          </p>
        </section>

        <section className="card">
          <h3>Schedule</h3>
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Patient</th>
                <th>Risk</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className={a.isOverbook ? 'ob' : ''}>
                  <td>
                    {istTime(a.start)} {a.token && <span className="token">#{a.token}</span>}
                  </td>
                  <td>
                    {a.Patient.firstName} {a.Patient.lastName}
                    {a.isOverbook && <span className="muted small"> (overbook)</span>}
                  </td>
                  <td><RiskBadge value={a.noShowRisk} /></td>
                  <td>{a.status.replace('_', ' ')}</td>
                  <td className="actions">
                    {(NEXT[a.status] || []).map((s) => (
                      <button key={s} className="small" onClick={() => move(a, s)}>
                        {label[s]}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
              {!list.length && (
                <tr>
                  <td colSpan="5" className="muted">Nothing booked</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
