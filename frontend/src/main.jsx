import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { AuthProvider, can, useAuth } from './auth';
import { BASE_PATH, DEMO } from './api';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Patients from './pages/Patients';
import Appointments from './pages/Appointments';
import Wards from './pages/Wards';
import Bills from './pages/Bills';
import './styles.css';

function Shell({ children }) {
  const { user, logout } = useAuth();
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <img src={`${BASE_PATH}logo.png`} alt="" width="28" height="28" /> MedCore
        </div>
        <nav>
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/patients">Patients</NavLink>
          {can(user, 'receptionist', 'nurse', 'doctor') && <NavLink to="/appointments">Appointments</NavLink>}
          <NavLink to="/wards">Wards &amp; beds</NavLink>
          {can(user, 'accountant', 'receptionist') && <NavLink to="/bills">Billing</NavLink>}
        </nav>
        <div className="me">
          <div>{user.name}</div>
          <small>{user.role}</small>
          <button className="link" onClick={logout}>Sign out</button>
        </div>
      </aside>
      <main>
        {DEMO && <DemoBanner />}
        {children}
      </main>
    </div>
  );
}

function DemoBanner() {
  async function reset() {
    const { resetDemo } = await import('./demo/server.js');
    resetDemo();
    window.location.reload();
  }
  return (
    <div className="demo-banner">
      Live demo. The API runs inside your browser with sample data, and changes stay on this device.{' '}
      <button className="link" onClick={reset}>Reset data</button>
    </div>
  );
}

function Private({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="muted pad">Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  return <Shell>{children}</Shell>;
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Private><Dashboard /></Private>} />
      <Route path="/patients" element={<Private><Patients /></Private>} />
      <Route path="/appointments" element={<Private><Appointments /></Private>} />
      <Route path="/wards" element={<Private><Wards /></Private>} />
      <Route path="/bills" element={<Private><Bills /></Private>} />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename={BASE_PATH.replace(/\/$/, '')}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
