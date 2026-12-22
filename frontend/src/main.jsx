import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import Sidebar from './components/Sidebar.jsx';
import Header from './components/Header.jsx';
import Activity from './pages/Activity.jsx';
import AuditDetail from './pages/AuditDetail.jsx';
import AuditHistory from './pages/AuditHistory.jsx';
import Audits from './pages/Audits.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Drafts from './pages/Drafts.jsx';
import Emails from './pages/Emails.jsx';
import Leads from './pages/Leads.jsx';
import Orders from './pages/Orders.jsx';
import PaymentReturn from './pages/PaymentReturn.jsx';
import './styles/app.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/dashboard.css';

function AppLayout() {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-content">
        <Header />
        <main className="app-main">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/audit" element={<Audits />} />
            <Route path="/history" element={<AuditHistory />} />
            <Route path="/audits/:id" element={<AuditDetail />} />
            <Route path="/leads" element={<Leads />} />
            <Route path="/emails" element={<Emails />} />
            <Route path="/emails/:id" element={<Emails />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/activity" element={<Activity />} />
            <Route path="/drafts" element={<Drafts />} />
            <Route path="/payment/return" element={<PaymentReturn />} />
            <Route path="/payment/result" element={<PaymentReturn />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AppLayout />
  </BrowserRouter>,
);
