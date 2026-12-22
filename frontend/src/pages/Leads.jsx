import { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Send, UserPlus } from 'lucide-react';
import { api, apiGet } from '../services/api.js';
import DataTable from '../components/DataTable.jsx';
import EmptyState from '../components/EmptyState.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

const maskPhone = (phone) => phone ? `•••• ${phone.slice(-4)}` : '—';

export default function Leads() {
  const [leads, setLeads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [audits, setAudits] = useState([]);
  const [connection, setConnection] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [form, setForm] = useState({ auditId: '', name: '', phoneNumber: '', whatsappOptIn: false });
  const [messageLeadId, setMessageLeadId] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [messageMode, setMessageMode] = useState('text');
  const [draftMessage, setDraftMessage] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [templateParameters, setTemplateParameters] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem('whatsappAdminToken') || '');

  const load = useCallback(async () => {
    const [nextLeads, nextAudits] = await Promise.all([api('/leads'), api('/audits')]);
    setLeads(nextLeads);
    setAudits(nextAudits);
    if (!adminToken) {
      setMessages([]);
      setTemplates([]);
      setConnection(null);
      return;
    }

    const [healthResult, templateResult, messageResult] = await Promise.allSettled([
      apiGet('/whatsapp/health'),
      apiGet('/whatsapp/templates'),
      apiGet('/whatsapp/messages'),
    ]);
    setConnection(healthResult.status === 'fulfilled' ? healthResult.value : null);
    setTemplates(templateResult.status === 'fulfilled' ? templateResult.value : []);
    setMessages(messageResult.status === 'fulfilled' ? messageResult.value : []);
    const failedResult = [healthResult, templateResult, messageResult].find((result) => result.status === 'rejected');
    if (failedResult) setError(failedResult.reason?.message || 'WhatsApp management data could not be loaded');
  }, [adminToken]);
  useEffect(() => {
    setError('');
    load()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [load, adminToken]);

  async function saveLead(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/leads', { ...form, auditId: Number(form.auditId) });
      setForm({ auditId: '', name: '', phoneNumber: '', whatsappOptIn: false });
      setNotice('Lead saved successfully.');
      await load();
    } catch (e) {
      setError(e.message);
    } finally { setBusy(false); }
  }

  async function sendMessage(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body = messageMode === 'text'
        ? { leadId: Number(messageLeadId), phone: recipientPhone, message: draftMessage }
        : {
          leadId: Number(messageLeadId),
          phone: recipientPhone,
          templateName: selectedTemplate.split('|')[0],
          ...(selectedTemplate.split('|')[1] ? { languageCode: selectedTemplate.split('|')[1] } : {}),
          parameters: templateParameters.split('\n').map((value) => value.trim()).filter(Boolean),
        };
      const result = await api('/whatsapp/send', body);
      setNotice(`${result.messageStatus}: Twilio accepted the message. Delivery requires a status webhook.`);
      setDraftMessage('');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  if (loading) return <LoadingSpinner label="Loading leads…" />;
  const latestMessage = new Map();
  const providerName = 'Twilio';
  messages.forEach((message) => { if (!latestMessage.has(message.leadId)) latestMessage.set(message.leadId, message); });
  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      {notice && <div className="notice-message"><MessageCircle size={17} />{notice}</div>}
      <section className="panel">
        <label>WhatsApp admin token
          <input
            type="password"
            autoComplete="off"
            value={adminToken}
            onChange={(event) => {
              const value = event.target.value;
              setAdminToken(value);
              sessionStorage.setItem('whatsappAdminToken', value);
            }}
          />
        </label>
        <p className="form-hint">The backend administrator token is kept in this browser tab and sent only with WhatsApp API requests.</p>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2><MessageCircle size={19} /> {providerName} WhatsApp settings</h2><p>Connection checks run through the backend. The Auth Token is never returned.</p></div></div>
        {!adminToken ? <p className="muted">Enter the backend admin token to check {providerName} connectivity.</p> : (
          <>
            <p><StatusBadge status={connection?.connected ? 'connected' : 'disconnected'}>{connection?.connected ? 'Connected' : 'Disconnected'}</StatusBadge></p>
            <p>Configured WhatsApp sender: <strong>{connection?.phoneNumber || (connection?.configuration?.senderConfigured ? 'Configured; display number unavailable' : 'Not configured')}</strong></p>
            <p>Twilio Account SID: <strong>{connection?.accountSid || 'Not configured'}</strong></p>
            <p>Integration mode: <strong>{connection?.provider || 'TWILIO'}</strong></p>
            <p>Webhook configuration: <StatusBadge status={connection?.configuration?.canReceiveWebhooks ? 'configured' : 'disconnected'}>{connection?.configuration?.canReceiveWebhooks ? 'Configured' : 'Incomplete'}</StatusBadge></p>
            <p>Configuration status: <StatusBadge status={connection?.configuration?.configured ? 'configured' : 'disconnected'}>{connection?.configuration?.configured ? 'Valid' : 'Configuration error'}</StatusBadge></p>
            {connection?.configuration?.missing?.length > 0 && <p className="form-hint">Missing backend settings: {connection.configuration.missing.join(', ')}</p>}
            {connection?.configuration?.invalid?.length > 0 && <p className="form-hint">Invalid backend settings: {connection.configuration.invalid.join(', ')}</p>}
            <p className="form-hint">Last successful API request: {connection?.lastSuccessfulApiRequest ? new Date(connection.lastSuccessfulApiRequest).toLocaleString() : 'Not yet recorded'}</p>
            {connection?.error && <ErrorMessage>{connection.error}</ErrorMessage>}
            <p className="form-hint">Local webhook testing requires a public HTTPS tunnel, such as ngrok. Configure the generated URLs as the backend webhook URLs and in Twilio Sandbox Settings; do not hardcode a tunnel address.</p>
          </>
        )}
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2><Send size={19} /> Send a WhatsApp message</h2><p>Only leads with current explicit consent are eligible. Delivery appears after {providerName} confirms it by webhook.</p></div></div>
        <form className="lead-form" onSubmit={sendMessage}>
          <label>Recipient lead
            <select required value={messageLeadId} onChange={(event) => {
              const leadId = event.target.value;
              setMessageLeadId(leadId);
              setRecipientPhone(leads.find((lead) => String(lead.id) === leadId)?.phoneNumber || '');
            }}>
              <option value="">Select a consented lead</option>
              {leads.map((lead) => (
                <option
                  key={lead.id}
                  value={lead.id}
                  disabled={!lead.whatsappOptIn || Boolean(lead.whatsappOptOutAt) || !lead.consentTimestamp}
                >
                  {lead.name} · {maskPhone(lead.phoneNumber)} · {lead.whatsappOptIn && !lead.whatsappOptOutAt && lead.consentTimestamp ? 'Opted in' : 'No active consent'}
                </option>
              ))}
            </select>
          </label>
          <label>Recipient phone number
            <input required type="tel" inputMode="tel" autoComplete="tel" placeholder="+97455123456" value={recipientPhone} onChange={(event) => setRecipientPhone(event.target.value)} />
          </label>
          <label>Message type
            <select value={messageMode} onChange={(event) => setMessageMode(event.target.value)}>
              <option value="text">Free-form text (24-hour customer service window only)</option>
              <option value="template">Approved template</option>
            </select>
          </label>
          {messageMode === 'text' ? (
            <label>Message<textarea required maxLength="1600" rows="4" value={draftMessage} onChange={(event) => setDraftMessage(event.target.value)} placeholder="Write a message for the selected lead" /></label>
          ) : (
            <>
              <label>Approved {providerName} Content template
                <select required value={selectedTemplate} onChange={(event) => setSelectedTemplate(event.target.value)}>
                  <option value="">Select an approved template</option>
                  {templates.map((template) => (
                    <option key={template.sid} value={`${template.sid}|`}>
                      {template.name} · {template.sid}
                    </option>
                  ))}
                </select>
              </label>
              <label>Template body parameters (one per line)
                <textarea rows="3" value={templateParameters} onChange={(event) => setTemplateParameters(event.target.value)} placeholder="Optional parameter values, in template order" />
              </label>
            </>
          )}
          <button disabled={busy || !adminToken || !messageLeadId}><Send size={14} />{busy ? 'Sending…' : 'Send message'}</button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2><UserPlus size={19} /> Add a lead</h2><p>Use fictional contact details for testing.</p></div></div>
        <form className="lead-form" onSubmit={saveLead}>
          <label>Related website audit
            <select required value={form.auditId} onChange={(event) => setForm({ ...form, auditId: event.target.value })}>
              <option value="">Select an audit</option>
              {audits.map((audit) => <option value={audit.id} key={audit.id}>{audit.websiteUrl}</option>)}
            </select>
          </label>
          <label>Lead name<input required maxLength="100" placeholder="Fictional lead name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Test phone number<input required type="tel" placeholder="+10000000000" value={form.phoneNumber} onChange={(event) => setForm({ ...form, phoneNumber: event.target.value })} /></label>
          <label className="consent-label"><input type="checkbox" checked={form.whatsappOptIn} onChange={(event) => setForm({ ...form, whatsappOptIn: event.target.checked })} /><span>I explicitly consent to a WhatsApp follow-up</span></label>
          <p className="form-hint">WhatsApp messages are only available for leads who have explicitly opted in. The backend enforces this consent.</p>
          <button disabled={busy || audits.length === 0}>{busy ? 'Saving…' : 'Save lead'}</button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-heading"><div><h2>Lead directory</h2><p>{leads.length} saved leads</p></div></div>
        <DataTable rows={leads} emptyTitle="No leads yet" emptyDescription="Add a fictional lead to get started." columns={[
          { key: 'name', label: 'Lead name', render: (lead) => <strong className="table-main">{lead.name}</strong> },
          { key: 'phoneNumber', label: 'Phone', render: (lead) => maskPhone(lead.phoneNumber) },
          { key: 'consentTimestamp', label: 'WhatsApp consent', render: (lead) => {
            const activeConsent = lead.whatsappOptIn && lead.consentTimestamp && !lead.whatsappOptOutAt;
            return <StatusBadge status={activeConsent ? 'opted-in' : 'no-consent'}>{lead.whatsappOptOutAt ? 'Opted out' : activeConsent ? 'Opted in' : 'No consent'}</StatusBadge>;
          } },
          { key: 'message', label: 'Latest message', render: (lead) => {
            const message = latestMessage.get(lead.id);
            return message ? <><StatusBadge status={message.executionMode}>{message.executionMode}</StatusBadge> <StatusBadge status={message.messageStatus}>{message.messageStatus}</StatusBadge></> : <span className="muted">No attempts</span>;
          } },
          { key: 'createdAt', label: 'Created', render: (lead) => new Date(lead.createdAt).toLocaleDateString() },
          { key: 'actions', label: 'Actions', render: (lead) => <button className="button-small" disabled={busy || !lead.whatsappOptIn || !lead.consentTimestamp || Boolean(lead.whatsappOptOutAt)} onClick={() => { setMessageLeadId(String(lead.id)); setRecipientPhone(lead.phoneNumber); setMessageMode('text'); }}><Send size={14} /> Write follow-up</button> },
        ]} />
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2>WhatsApp message history</h2><p>Accepted means accepted by the provider, not confirmed delivered.</p></div></div>
        {messages.length === 0 ? <EmptyState title="No message attempts" description="Opted-in lead message attempts will appear here." /> : (
          <DataTable rows={messages} columns={[
            { key: 'leadId', label: 'Lead', render: (message) => `Lead #${message.leadId}` },
            { key: 'direction', label: 'Direction', render: (message) => message.direction || 'OUTBOUND' },
            { key: 'messageBody', label: 'Content', render: (message) => message.messageBody || (message.messageTemplate !== 'text' ? `Template: ${message.messageTemplate}` : '—') },
            { key: 'messageStatus', label: 'Status', render: (message) => <StatusBadge status={message.messageStatus}>{message.messageStatus}</StatusBadge> },
            { key: 'phoneNumber', label: 'Recipient', render: (message) => maskPhone(message.phoneNumber || message.recipient) },
            { key: 'errorMessage', label: 'Error', render: (message) => message.errorMessage || '—' },
            { key: 'createdAt', label: 'Date', render: (message) => new Date(message.createdAt).toLocaleString() },
          ]} />
        )}
      </section>
      <section className="panel">
        <div className="panel-heading"><div><h2>Incoming WhatsApp messages</h2><p>Inbound messages are stored only after Twilio webhook signature verification.</p></div></div>
        <DataTable
          rows={messages.filter((message) => message.direction === 'INBOUND')}
          emptyTitle="No incoming messages"
          emptyDescription="Verified incoming messages will appear here."
          columns={[
            { key: 'phoneNumber', label: 'Sender', render: (message) => maskPhone(message.phoneNumber || message.recipient) },
            { key: 'messageBody', label: 'Message', render: (message) => message.messageBody || '—' },
            { key: 'createdAt', label: 'Received', render: (message) => new Date(message.createdAt).toLocaleString() },
          ]}
        />
      </section>
    </div>
  );
}
