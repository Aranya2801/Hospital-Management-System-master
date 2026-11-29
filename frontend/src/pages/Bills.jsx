import { useEffect, useState } from 'react';
import { api, rupees } from '../api';
import { can, useAuth } from '../auth';

function BillDetail({ id, onChange }) {
  const { user } = useAuth();
  const [bill, setBill] = useState(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('upi');
  const [err, setErr] = useState('');

  const load = () => api.get(`/bills/${id}`).then(setBill);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function act(fn) {
    setErr('');
    try {
      await fn();
      await load();
      onChange();
    } catch (e) {
      setErr(e.message);
    }
  }

  if (!bill) return null;
  return (
    <section className="card">
      <div className="toolbar">
        <h3>{bill.number}</h3>
        <span className={`badge st-${bill.status}`}>{bill.status.replace('_', ' ')}</span>
      </div>
      <p>
        {bill.Patient.firstName} {bill.Patient.lastName} <span className="mono muted">{bill.Patient.mrn}</span>
      </p>
      <table>
        <thead>
          <tr><th>Item</th><th>Qty</th><th>Rate</th><th>GST</th><th className="num">Amount</th></tr>
        </thead>
        <tbody>
          {bill.items.map((i) => (
            <tr key={i.id}>
              <td>{i.description}</td>
              <td>{i.qty}</td>
              <td>{rupees(i.unitPrice)}</td>
              <td>{i.gstRate}%</td>
              <td className="num">{rupees(i.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan="4">Subtotal</td><td className="num">{rupees(bill.subtotal)}</td></tr>
          {bill.discount > 0 && <tr><td colSpan="4">Discount</td><td className="num">−{rupees(bill.discount)}</td></tr>}
          <tr><td colSpan="4">CGST + SGST</td><td className="num">{rupees(bill.gst.cgst)} + {rupees(bill.gst.sgst)}</td></tr>
          <tr className="total"><td colSpan="4">Total</td><td className="num">{rupees(bill.total)}</td></tr>
          <tr><td colSpan="4">Paid</td><td className="num">{rupees(bill.paid)}</td></tr>
          <tr className="total"><td colSpan="4">Balance</td><td className="num">{rupees(bill.balance)}</td></tr>
        </tfoot>
      </table>
      {err && <p className="error">{err}</p>}
      {bill.status === 'draft' && can(user, 'accountant') && (
        <button onClick={() => act(() => api.post(`/bills/${id}/issue`))}>Issue bill</button>
      )}
      {['issued', 'partially_paid'].includes(bill.status) && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => api.post(`/bills/${id}/payments`, { amount: Math.round(Number(amount) * 100), method })).then(() => setAmount(''));
          }}
        >
          <input type="number" step="0.01" min="0.01" placeholder="Amount ₹" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {['upi', 'cash', 'card', 'insurance', 'bank'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <button>Record payment</button>
        </form>
      )}
    </section>
  );
}

export default function Bills() {
  const [bills, setBills] = useState([]);
  const [open, setOpen] = useState(null);
  const [status, setStatus] = useState('');

  const load = () => api.get(`/bills${status ? `?status=${status}` : ''}`).then(setBills);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return (
    <>
      <div className="toolbar">
        <h2>Billing</h2>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          {['draft', 'issued', 'partially_paid', 'paid', 'void'].map((s) => (
            <option key={s} value={s}>{s.replace('_', ' ')}</option>
          ))}
        </select>
      </div>
      <div className="two-col">
        <table>
          <thead>
            <tr><th>No.</th><th>Patient</th><th>Status</th><th className="num">Total</th></tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.id} onClick={() => setOpen(b.id)} className={open === b.id ? 'sel clickable' : 'clickable'}>
                <td className="mono">{b.number}</td>
                <td>{b.Patient.firstName} {b.Patient.lastName}</td>
                <td>{b.status.replace('_', ' ')}</td>
                <td className="num">{rupees(b.total)}</td>
              </tr>
            ))}
            {!bills.length && <tr><td colSpan="4" className="muted">No bills</td></tr>}
          </tbody>
        </table>
        {open && <BillDetail id={open} onChange={load} />}
      </div>
    </>
  );
}
