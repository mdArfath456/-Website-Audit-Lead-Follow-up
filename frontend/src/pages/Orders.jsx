import { useCallback, useEffect, useState } from 'react';
import { CreditCard, RefreshCw, Wallet } from 'lucide-react';
import { api, apiGet } from '../services/api.js';
import DataTable from '../components/DataTable.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

export default function Orders() {
  const [orders, setOrders] = useState([]);
  const [audits, setAudits] = useState([]);
  const [leads, setLeads] = useState([]);
  const [service, setService] = useState({ name: 'Extended Website Audit', amount: 1000, currency: 'QAR' });
  const [mode, setMode] = useState('SIMULATED');
  const [auditId, setAuditId] = useState('');
  const [leadId, setLeadId] = useState('');
  const [customer, setCustomer] = useState({ firstName: '', lastName: '', email: '', phoneNumber: '' });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [orderSubmitted, setOrderSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [nextOrders, nextAudits, nextLeads, health] = await Promise.all([api('/orders'), api('/audits'), api('/leads'), api('/health')]);
    setOrders(nextOrders);
    setAudits(nextAudits);
    setLeads(nextLeads);
    setMode(health.skipcashMode);
    if (health.extendedAudit) setService(health.extendedAudit);
    setAuditId((current) => current || String(nextAudits[0]?.id || ''));
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)).finally(() => setLoading(false)); }, [load]);

  async function createOrder(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await api('/orders', { auditId: Number(auditId), leadId: leadId ? Number(leadId) : null });
      setOrderSubmitted(true);
      setNotice('Order created. Continue to payment from the order list.');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function runPayment(order, path = '/payments/skipcash/create') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api(path, {
        orderId: order.id,
        firstName: customer.firstName,
        lastName: customer.lastName,
        email: customer.email,
        phoneNumber: customer.phoneNumber,
      });
      if (result.checkoutUrl) {
        window.location.assign(result.checkoutUrl);
        return;
      }
      if (result.changed === false) setNotice('No payment state change was reported.');
      else setNotice(path.includes('initiate') ? 'Payment initialized. This environment uses the simulated adapter.' : 'Payment status refreshed from the backend.');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function refreshPayment(order) {
    setBusy(true);
    setError('');
    try {
      if (order.payments?.[0]?.executionMode === 'LIVE') {
        await api('/payments/skipcash/verify', { orderId: order.id });
      } else {
        const fresh = await apiGet(`/payments/${order.id}`);
        setOrders((current) => current.map((item) => item.id === order.id ? fresh : item));
        setNotice('Current simulated payment state loaded from the backend.');
        return;
      }
      await load();
      setNotice('Payment status refreshed.');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function simulate(orderId, outcome) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/payments/skipcash/simulate', { orderId, outcome });
      setNotice(`Simulated payment state updated to ${outcome}. This is not a real provider payment.`);
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  if (loading) return <LoadingSpinner label="Loading orders…" />;
  const availableLeads = leads.filter((lead) => !auditId || lead.auditId === Number(auditId));
  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      {notice && <div className="notice-message"><Wallet size={17} />{notice}</div>}
      <section className="purchase-card">
        <div className="purchase-copy">
          <span className="eyebrow"><CreditCard size={15} /> ONE-TIME SERVICE · {mode === 'SIMULATED' ? 'SIMULATED MODE' : 'SANDBOX'}</span>
          <h2>{service.name}</h2>
          <p>A deeper website assessment covering performance, technical SEO, on-page SEO, accessibility and optimization opportunities.</p>
          <div className="price-line"><strong>{(service.amount / 100).toFixed(2)}</strong><span>{service.currency} · one-time</span></div>
        </div>
        <form className="purchase-form" onSubmit={createOrder}>
          <label>Related website audit
            <select required value={auditId} onChange={(event) => { setAuditId(event.target.value); setLeadId(''); setOrderSubmitted(false); }}>
              <option value="">Select an audit</option>{audits.map((audit) => <option key={audit.id} value={audit.id}>{audit.websiteUrl}</option>)}
            </select>
          </label>
          <label>Lead (optional)
            <select value={leadId} onChange={(event) => { setLeadId(event.target.value); setOrderSubmitted(false); }}>
              <option value="">No lead selected</option>{availableLeads.map((lead) => <option key={lead.id} value={lead.id}>{lead.name}</option>)}
            </select>
          </label>
          <div className="purchase-fields">
            <label>First name<input required maxLength="60" value={customer.firstName} onChange={(event) => { setCustomer({ ...customer, firstName: event.target.value }); setOrderSubmitted(false); }} /></label>
            <label>Last name<input required maxLength="60" value={customer.lastName} onChange={(event) => { setCustomer({ ...customer, lastName: event.target.value }); setOrderSubmitted(false); }} /></label>
            <label>Email<input required type="email" maxLength="255" value={customer.email} onChange={(event) => { setCustomer({ ...customer, email: event.target.value }); setOrderSubmitted(false); }} /></label>
            <label>Phone number<input required pattern="\+[1-9][0-9]{7,14}" placeholder="+97455123456" value={customer.phoneNumber} onChange={(event) => { setCustomer({ ...customer, phoneNumber: event.target.value }); setOrderSubmitted(false); }} /></label>
          </div>
          <button disabled={busy || audits.length === 0 || orderSubmitted}>{busy ? 'Creating…' : 'Create order'}</button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-heading"><div><h2>Orders & payments</h2><p>{orders.length} saved orders · No card details are collected or stored.</p></div><StatusBadge status={mode}>{mode}</StatusBadge></div>
        <DataTable rows={orders} emptyTitle="No orders yet" emptyDescription="Create an Extended Audit order above." columns={[
          { key: 'id', label: 'Order', render: (order) => <strong className="table-main">#{order.id} · {order.productName}</strong> },
          { key: 'amount', label: 'Amount', render: (order) => `${(order.amount / 100).toFixed(2)} ${order.currency}` },
          { key: 'providerReference', label: 'Payment reference', render: (order) => order.payments?.[0]?.providerReference || <span className="muted">Not started</span> },
          { key: 'orderStatus', label: 'Status', render: (order) => <StatusBadge status={order.orderStatus}>{order.orderStatus}</StatusBadge> },
          { key: 'createdAt', label: 'Created', render: (order) => new Date(order.createdAt).toLocaleString() },
          { key: 'actions', label: 'Actions', render: (order) => (
            <div className="table-actions">
              {!order.payments?.some((payment) => ['PENDING', 'PAID', 'CREATING'].includes(payment.paymentStatus)) && <button className="button-small" disabled={busy} onClick={() => runPayment(order)}><Wallet size={14} /> {order.payments?.length ? 'Retry' : 'Pay'}</button>}
              {!!order.payments?.length && <button className="button-small button-secondary" disabled={busy} onClick={() => refreshPayment(order)}><RefreshCw size={14} /> Refresh</button>}
              {!!order.payments?.length && order.payments[0].executionMode === 'MOCK' && order.orderStatus === 'PENDING' && <>
                <button className="button-small button-secondary" disabled={busy} onClick={() => simulate(order.id, 'PAID')}>Simulate paid</button>
                <button className="button-small button-secondary" disabled={busy} onClick={() => simulate(order.id, 'FAILED')}>Simulate failed</button>
              </>}
            </div>
          ) },
        ]} />
      </section>
    </div>
  );
}
