import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, Send, UserPlus } from 'lucide-react';
import AdminAccess from '../components/AdminAccess.jsx';
import DataTable from '../components/DataTable.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { api, apiGet } from '../services/api.js';

const maskPhone = (phone) => phone ? `•••• ${phone.slice(-4)}` : '—';

export default function Leads() {
  const [leads, setLeads] = useState([]);
  const [audits, setAudits] = useState([]);
  const [form, setForm] = useState({ auditId: '', name: '', phoneNumber: '', email: '', emailConsent: false });
  const [adminToken, setAdminToken] = useState('');
  const [localOnlyAdmin, setLocalOnlyAdmin] = useState(false);
  const [editingLeadId, setEditingLeadId] = useState('');
  const [contactForm, setContactForm] = useState({ email: '', emailConsent: false });
  const [leadSubmitted, setLeadSubmitted] = useState(false);
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const access = await apiGet('/email/access');
    const allowLocalAdmin = access.localOnly === true;
    setLocalOnlyAdmin(allowLocalAdmin);
    const [nextLeads, nextAudits] = await Promise.all([api('/leads'), api('/audits')]);
    if (adminToken || allowLocalAdmin) {
      try {
        setLeads(await apiGet('/email/leads'));
      } catch (e) {
        setLeads(nextLeads);
        setError(e.message);
      }
    } else {
      setLeads(nextLeads);
    }
    setAudits(nextAudits);
  }, [adminToken]);

  useEffect(() => {
    load().catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [load]);

  const hasAdminAccess = Boolean(adminToken || localOnlyAdmin);

  async function saveLead(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/leads', {
        ...form,
        auditId: Number(form.auditId),
        phoneNumber: form.phoneNumber || undefined,
        email: form.email || undefined,
      });
      setLeadSubmitted(true);
      setForm({ auditId: '', name: '', phoneNumber: '', email: '', emailConsent: false });
      setNotice('Lead saved successfully.');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function optOut(lead) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/email/lead/${lead.id}/opt-out`, {});
      setNotice(`Email opt-out recorded for ${lead.name}.`);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveContact(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/email/lead/${editingLeadId}/contact`, contactForm);
      setContactSubmitted(true);
      setNotice('Lead email and consent updated.');
      setEditingLeadId('');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingSpinner label="Loading leads…" />;
  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      {notice && <div className="notice-message"><Mail size={17} />{notice}</div>}
      {!localOnlyAdmin && <AdminAccess connected={Boolean(adminToken)} onAccessChange={setAdminToken} />}
      {editingLeadId && (
        <section className="panel">
          <div className="panel-heading"><div><h2>Update lead email and consent</h2><p>Changing an email address clears consent for the previous address.</p></div></div>
          <form className="lead-form" onSubmit={saveContact}>
            <label>Email address<input required type="email" maxLength="254" value={contactForm.email} onChange={(event) => { setContactForm({ ...contactForm, email: event.target.value }); setContactSubmitted(false); }} /></label>
            <label className="consent-label"><input type="checkbox" checked={contactForm.emailConsent} onChange={(event) => { setContactForm({ ...contactForm, emailConsent: event.target.checked }); setContactSubmitted(false); }} /><span>This lead explicitly consents to email follow-ups at this address</span></label>
            <p className="form-hint">Enabling consent records the current time. An opted-out lead must explicitly consent again before future follow-ups.</p>
            <div className="table-actions"><button disabled={busy || !hasAdminAccess || contactSubmitted}>{busy ? 'Saving…' : 'Save contact'}</button><button type="button" className="button-secondary" onClick={() => setEditingLeadId('')}>Cancel</button></div>
          </form>
        </section>
      )}
      <section className="panel">
        <div className="panel-heading"><div><h2><UserPlus size={19} /> Add a lead</h2><p>Consent is recorded only when explicitly selected; use an accurate consent timestamp.</p></div></div>
        <form className="lead-form" onSubmit={saveLead}>
          <label>Related website audit
            <select required value={form.auditId} onChange={(event) => { setForm({ ...form, auditId: event.target.value }); setLeadSubmitted(false); }}>
              <option value="">Select an audit</option>
              {audits.map((audit) => <option value={audit.id} key={audit.id}>{audit.websiteUrl}</option>)}
            </select>
          </label>
          <label>Lead name<input required maxLength="100" value={form.name} onChange={(event) => { setForm({ ...form, name: event.target.value }); setLeadSubmitted(false); }} /></label>
          <label>Email address<input required={form.emailConsent} type="email" maxLength="254" value={form.email} onChange={(event) => { setForm({ ...form, email: event.target.value }); setLeadSubmitted(false); }} /></label>
          <label>Phone number (optional)<input type="tel" inputMode="tel" placeholder="+97455123456" value={form.phoneNumber} onChange={(event) => { setForm({ ...form, phoneNumber: event.target.value }); setLeadSubmitted(false); }} /></label>
          <label className="consent-label"><input type="checkbox" checked={form.emailConsent} onChange={(event) => { setForm({ ...form, emailConsent: event.target.checked }); setLeadSubmitted(false); }} /><span>This person explicitly consents to email follow-ups</span></label>
          <p className="form-hint">Email opt-in requires an email address. Existing WhatsApp consent is not treated as email consent.</p>
          <button disabled={busy || !hasAdminAccess || audits.length === 0 || leadSubmitted}>{busy ? 'Saving…' : 'Save lead'}</button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2>Lead directory</h2><p>{leads.length} saved leads</p></div></div>
        <DataTable rows={leads} emptyTitle="No leads yet" emptyDescription="Add a lead to begin." columns={[
          { key: 'name', label: 'Lead name', render: (lead) => <strong className="table-main">{lead.name}</strong> },
          { key: 'email', label: 'Email', render: (lead) => lead.email || '—' },
          { key: 'phoneNumber', label: 'Phone', render: (lead) => maskPhone(lead.phoneNumber) },
          { key: 'emailConsent', label: 'Email consent', render: (lead) => {
            const active = lead.emailConsent === true && lead.emailConsentAt && !lead.emailOptOutAt;
            return <StatusBadge status={active ? 'opted-in' : 'no-consent'}>{lead.emailOptOutAt ? 'Opted out' : active ? 'Opted in' : 'No consent'}</StatusBadge>;
          } },
          { key: 'createdAt', label: 'Created', render: (lead) => new Date(lead.createdAt).toLocaleDateString() },
          { key: 'actions', label: 'Actions', render: (lead) => (
            <div className="table-actions">
              <Link className="button-small" to="/emails"><Send size={14} /> Compose</Link>
              <button className="button-small" disabled={busy || !hasAdminAccess} onClick={() => {
                setEditingLeadId(String(lead.id));
                setContactSubmitted(false);
                setContactForm({ email: lead.email || '', emailConsent: Boolean(lead.emailConsent && !lead.emailOptOutAt) });
              }}>Edit consent</button>
              {lead.emailConsent && !lead.emailOptOutAt && <button className="button-small" disabled={busy || !hasAdminAccess} onClick={() => optOut(lead)}>Record opt-out</button>}
            </div>
          ) },
        ]} />
      </section>
    </div>
  );
}
