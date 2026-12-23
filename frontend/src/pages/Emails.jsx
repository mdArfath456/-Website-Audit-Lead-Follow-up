import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, Mail, RefreshCw, Send } from 'lucide-react';
import DataTable from '../components/DataTable.jsx';
import EmptyState from '../components/EmptyState.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { api, apiGet } from '../services/api.js';

const PAGE_SIZE = 20;

export default function Emails() {
  const { id } = useParams();
  const adminToken = sessionStorage.getItem('emailAdminToken') || '';
  const [localOnlyAdmin, setLocalOnlyAdmin] = useState(false);
  const [leads, setLeads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [leadId, setLeadId] = useState('');
  const [mode, setMode] = useState('custom');
  const [template, setTemplate] = useState('lead-follow-up');
  const [form, setForm] = useState({ to: '', subject: '', text: '', html: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const access = await apiGet('/email/access');
    const allowLocalAdmin = access.localOnly === true;
    setLocalOnlyAdmin(allowLocalAdmin);
    if (!adminToken && !allowLocalAdmin) {
      setMessages([]);
      setMessage(null);
      setLeads(await api('/leads'));
      return;
    }
    const nextLeads = await apiGet('/email/leads');
    setLeads(nextLeads);
    if (id) {
      setMessage(await apiGet(`/email/messages/${id}`));
      setMessages([]);
    } else {
      const history = await apiGet(`/email/messages?page=${page}&pageSize=${PAGE_SIZE}`);
      setMessages(history.items);
      setTotal(history.total);
      setMessage(null);
    }
  }, [adminToken, id, page]);

  useEffect(() => {
    setLoading(true);
    setError('');
    load().catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [load]);

  function chooseLead(value) {
    setLeadId(value);
    setSubmitted(false);
    const lead = leads.find((item) => String(item.id) === value);
    setForm((current) => ({ ...current, to: lead?.email || '' }));
  }

  async function checkConnection() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/email/test-connection', {});
      setNotice('SMTP connection and authentication verified.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'template') {
        if (!leadId) throw new Error('Choose an opted-in lead before sending a follow-up template.');
        const response = await api(`/email/lead/${leadId}/send`, {
          template,
          ...(template === 'lead-follow-up' ? { message: form.text } : {}),
        });
        setNotice(`${response.status}: SMTP accepted the message. Inbox delivery is not confirmed.`);
      } else {
        const response = await api('/email/send', {
          ...form,
          ...(leadId ? { leadId: Number(leadId) } : {}),
        });
        setNotice(`${response.status}: SMTP accepted the message. Inbox delivery is not confirmed.`);
      }
      setSubmitted(true);
      setForm({ to: '', subject: '', text: '', html: '' });
      setLeadId('');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingSpinner label="Loading outreach workspace…" />;

  const eligibleLeads = leads.filter((lead) => lead.email
    && lead.emailConsent === true
    && lead.emailConsentAt
    && !lead.emailOptOutAt);
  const hasAdminAccess = Boolean(adminToken || localOnlyAdmin);
  if (id && message) {
    return (
      <div className="page-stack">
        <Link className="icon-link" to="/emails">← Back to email history</Link>
        <ErrorMessage>{error}</ErrorMessage>
        <section className="panel">
          <div className="panel-heading">
            <div><h2>{message.subject}</h2><p>{new Date(message.createdAt).toLocaleString()}</p></div>
            <StatusBadge status={message.status}>{message.status}</StatusBadge>
          </div>
          <dl>
            <div><dt>From</dt><dd>{message.sender}</dd></div>
            <div><dt>To</dt><dd>{message.recipient}</dd></div>
            {message.messageId && <div><dt>SMTP message ID</dt><dd>{message.messageId}</dd></div>}
            {message.errorMessage && <div><dt>Error</dt><dd>{message.errorMessage}</dd></div>}
          </dl>
          <h3>Plain-text body</h3><pre className="email-body">{message.textBody}</pre>
          {message.htmlBody && <><h3>HTML body (source)</h3><pre className="email-body">{message.htmlBody}</pre></>}
          <p className="form-hint">SENT confirms SMTP acceptance only. It does not confirm delivery to the recipient’s inbox.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      {notice && <div className="notice-message"><CheckCircle2 size={17} />{notice}</div>}
      <section className="panel">
        <div className="panel-heading">
          <div><h2><Mail size={19} /> SMTP connection</h2></div>
          <div className="table-actions">
            <button type="button" className="button-secondary" disabled={!hasAdminAccess || busy} onClick={checkConnection}><RefreshCw size={15} />{busy ? 'Checking…' : 'Test connection'}</button>
          </div>
        </div>
        {!hasAdminAccess && <p className="muted">Email controls are disabled. For local testing, restart the backend with <code>npm run dev</code> from the backend folder.</p>}
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2><Send size={19} /> Compose email</h2><p>Lead follow-up templates can only be sent to a lead with current, recorded email consent.</p></div></div>
        <form className="lead-form" onSubmit={submit}>
          <label>Recipient lead (optional for manual email)
            <select value={leadId} onChange={(event) => chooseLead(event.target.value)}>
              <option value="">Manual recipient</option>
              {eligibleLeads.map((lead) => <option value={lead.id} key={lead.id}>{lead.name} · {lead.email}</option>)}
            </select>
          </label>
          {mode === 'template' && eligibleLeads.length === 0 && <p className="form-hint">No eligible leads: add a saved email address and record explicit email consent in Leads first.</p>}
          <label>Email type
            <select value={mode} onChange={(event) => { setMode(event.target.value); setSubmitted(false); }}>
              <option value="custom">Custom message</option>
              <option value="template">Lead template</option>
            </select>
          </label>
          {mode === 'template' ? (
            <>
              <label>Template
                <select value={template} onChange={(event) => { setTemplate(event.target.value); setSubmitted(false); }}>
                  <option value="lead-follow-up">Lead follow-up</option>
                  <option value="audit-completed">Audit completed</option>
                  <option value="welcome">Welcome</option>
                </select>
              </label>
              {template === 'lead-follow-up' && <label>Follow-up message<textarea required rows="4" maxLength="5000" value={form.text} onChange={(event) => { setForm({ ...form, text: event.target.value }); setSubmitted(false); }} /></label>}
            </>
          ) : (
            <>
              <label>Recipient email<input required type="email" maxLength="254" readOnly={Boolean(leadId)} value={form.to} onChange={(event) => { setForm({ ...form, to: event.target.value }); setSubmitted(false); }} /></label>
              {leadId && <p className="form-hint">For a selected lead, this address is taken from the saved lead record.</p>}
              <label>Subject<input required maxLength="200" value={form.subject} onChange={(event) => { setForm({ ...form, subject: event.target.value }); setSubmitted(false); }} /></label>
              <label>Plain-text message<textarea required rows="5" maxLength="10000" value={form.text} onChange={(event) => { setForm({ ...form, text: event.target.value }); setSubmitted(false); }} /></label>
              <label>Optional HTML body<textarea rows="4" maxLength="50000" value={form.html} onChange={(event) => { setForm({ ...form, html: event.target.value }); setSubmitted(false); }} /></label>
            </>
          )}
          <button disabled={busy || !hasAdminAccess || submitted || (mode === 'template' && (!leadId || !eligibleLeads.some((lead) => String(lead.id) === leadId)))}><Send size={14} />{busy ? 'Sending…' : 'Send email'}</button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2>Email history</h2><p>{total} saved messages · SENT means SMTP accepted the message, not inbox delivery.</p></div></div>
        {messages.length === 0 ? <EmptyState title="No email messages yet" description="Saved send attempts and their SMTP acceptance status will appear here." /> : (
          <DataTable rows={messages} columns={[
            { key: 'recipient', label: 'Recipient', render: (item) => item.recipient },
            { key: 'subject', label: 'Subject', render: (item) => <Link to={`/emails/${item.id}`}>{item.subject}</Link> },
            { key: 'status', label: 'Status', render: (item) => <StatusBadge status={item.status}>{item.status}</StatusBadge> },
            { key: 'direction', label: 'Direction', render: () => 'OUTBOUND' },
            { key: 'createdAt', label: 'Date', render: (item) => new Date(item.createdAt).toLocaleString() },
          ]} />
        )}
        {total > PAGE_SIZE && <div className="table-actions"><button className="button-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {Math.ceil(total / PAGE_SIZE)}</span><button className="button-secondary" disabled={page >= Math.ceil(total / PAGE_SIZE)} onClick={() => setPage(page + 1)}>Next</button></div>}
      </section>
    </div>
  );
}
