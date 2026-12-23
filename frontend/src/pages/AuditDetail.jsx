import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, apiGet } from '../services/api.js';
import AdminAccess from '../components/AdminAccess.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import { ArrowLeft, Mail, ShoppingBag } from 'lucide-react';

const FIELDS = { finalUrl: 'Final URL', httpStatus: 'HTTP status', pageTitle: 'Page title', metaDescription: 'Meta description', canonicalUrl: 'Canonical URL', firstH1: 'First H1', ogTitle: 'OG title', ogDescription: 'OG description' };

export default function AuditDetail() {
  const { id } = useParams();
  const [adminToken, setAdminToken] = useState('');
  const [localOnlyAdmin, setLocalOnlyAdmin] = useState(false);
  const [audit, setAudit] = useState(null);
  const [service, setService] = useState({ name: 'Extended Website Audit', amount: 1000, currency: 'QAR' });
  const [form, setForm] = useState({ name: '', email: '', phoneNumber: '', emailConsent: false });
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [leadSubmitted, setLeadSubmitted] = useState(false);
  const [orderCreated, setOrderCreated] = useState(false);

  const load = useCallback(() => api(`/audits/${id}`).then(setAudit), [id]);
  const hasAdminAccess = Boolean(adminToken || localOnlyAdmin);
  useEffect(() => {
    load().catch((e) => setNotice(e.message));
    apiGet('/email/access').then((access) => setLocalOnlyAdmin(access.localOnly === true)).catch((e) => setNotice(e.message));
    api('/health').then((h) => {
      if (h.extendedAudit) setService(h.extendedAudit);
    }).catch(() => {});
  }, [load]);

  async function run(action, done, onSuccess) {
    setBusy(true);
    try {
      const result = await action();
      onSuccess?.();
      await load();
      setNotice(done(result));
    } catch (e) {
      setNotice(e.message);
    }
    setBusy(false);
  }

  function addLead(event) {
    event.preventDefault();
    run(() => api('/leads', { ...form, auditId: Number(id) }), () => 'Lead saved', () => setLeadSubmitted(true));
  }

  if (!audit) return <div className="page-stack"><ErrorMessage>{notice}</ErrorMessage><p>Loading audit report…</p></div>;

  return (
    <div className="page-stack">
      <Link to="/history" className="icon-link"><ArrowLeft size={15} /> Back to audit history</Link>
      {!localOnlyAdmin && <AdminAccess connected={Boolean(adminToken)} onAccessChange={setAdminToken} />}
      <section className="audit-report card">
        <div className="panel-heading">
          <div><h2>{audit.websiteUrl}</h2><p>Submitted {new Date(audit.createdAt).toLocaleString()}</p></div>
          <StatusBadge status={audit.auditStatus}>{audit.auditStatus}</StatusBadge>
        </div>
        {audit.errorMessage && <p className="error">{audit.errorMessage}</p>}
        <dl className="audit-detail-grid">{[['websiteUrl', 'Submitted URL'], ...Object.entries(FIELDS)].map(([key, label]) => {
          const value = audit[key];
          const wide = ['metaDescription', 'ogDescription'].includes(key);
          return (
            <div className={`audit-detail${wide ? ' audit-detail--wide' : ''}${key === 'httpStatus' ? ' audit-detail--status' : ''}`} key={key}>
              <dt>{label}</dt>
              <dd className={value == null ? 'audit-detail-missing' : undefined}>{value ?? 'Not found'}</dd>
            </div>
          );
        })}</dl>
      </section>
      <form className="card" onSubmit={addLead}>
        <h2>Add a lead</h2>
        <p>Use fictional contact information for assessment testing.</p>
        <input required placeholder="Name" value={form.name} onChange={(e) => { setForm({ ...form, name: e.target.value }); setLeadSubmitted(false); }} />
        <input required={form.emailConsent} type="email" placeholder="Email address" value={form.email} onChange={(e) => { setForm({ ...form, email: e.target.value }); setLeadSubmitted(false); }} />
        <input placeholder="Phone number (optional)" value={form.phoneNumber} onChange={(e) => { setForm({ ...form, phoneNumber: e.target.value }); setLeadSubmitted(false); }} />
        <label className="consent-label"><input type="checkbox" checked={form.emailConsent} onChange={(e) => { setForm({ ...form, emailConsent: e.target.checked }); setLeadSubmitted(false); }} /> Explicitly consents to email follow-ups</label>
        {!hasAdminAccess && <p className="form-hint">Connect admin access above to enable lead management.</p>}
        <button disabled={busy || !hasAdminAccess || leadSubmitted}>{busy ? 'Saving…' : 'Save lead'}</button>
      </form>
      <div className="card">
        <h2><Mail size={18} /> Email follow-up</h2>
        <ErrorMessage>{notice}</ErrorMessage>
        <button className="button-link" disabled={busy || orderCreated} onClick={() => run(() => api('/orders', { auditId: Number(id), leadId: audit.leads[0]?.id }), () => 'Order created. Open Orders to continue.', () => setOrderCreated(true))}>
          <ShoppingBag size={15} /> Create {service.name} order · {(service.amount / 100).toFixed(2)} {service.currency}
        </button>
        {audit.leads.map((lead) => {
          const hasEmailConsent = lead.emailConsent === true && lead.emailConsentAt && lead.email;
          return (
            <p key={lead.id}>
              {lead.name} · {lead.email || 'No email'} · {lead.emailOptOutAt ? 'Opted out' : hasEmailConsent ? 'Email consent given' : 'No email consent'}
              <Link className="button-small" to="/emails">Compose or view email history</Link>
            </p>
          );
        })}
      </div>
    </div>
  );
}
