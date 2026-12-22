import { useState } from 'react';
import { Check, Copy, MessageSquareText, PencilLine } from 'lucide-react';
import ErrorMessage from '../components/ErrorMessage.jsx';

const DRAFTS = {
  linkedin: {
    title: 'LinkedIn post',
    audience: 'Small business owners',
    initial: 'Your homepage may be missing a meta description, canonical URL or clear page title. Our basic website metadata audit helps you spot these details quickly.',
    cta: 'Comment “AUDIT” to request a test audit.',
    metric: 'Measure the percentage of viewers who request an audit.',
  },
  whatsapp: {
    title: 'WhatsApp follow-up',
    audience: 'Prospects who explicitly opted in',
    initial: 'Hi! We reviewed the basic metadata on your website and found a few details worth checking. Would you like to see the audit summary?',
    cta: 'Reply YES to confirm you would like the summary.',
    metric: 'Measure the share of opted-in contacts who request a summary.',
  },
};

function read(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function DraftCard({ id, data, onError }) {
  const [text, setText] = useState(() => read(id, data.initial));
  const [copied, setCopied] = useState(false);
  function change(event) {
    setText(event.target.value);
    try { localStorage.setItem(id, event.target.value); } catch { onError('Could not save this draft in browser storage.'); }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { onError('Clipboard access is unavailable in this browser. You can select and copy the draft text.'); }
  }
  const Icon = id === 'linkedin' ? PencilLine : MessageSquareText;
  return (
    <section className="draft-card panel">
      <div className="draft-title"><span><Icon size={19} /></span><div><h2>{data.title}</h2><p>Editable draft · Not sent or published</p></div></div>
      <div className="draft-meta"><div><span>Target audience</span><strong>{data.audience}</strong></div><div><span>Call to action</span><strong>{data.cta}</strong></div><div><span>Success metric</span><strong>{data.metric}</strong></div></div>
      <label className="draft-input-label" htmlFor={`${id}-draft`}>Draft content</label>
      <textarea id={`${id}-draft`} rows="5" value={text} onChange={change} />
      <button className="button-secondary" type="button" onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copied' : 'Copy draft'}</button>
    </section>
  );
}

export default function Drafts() {
  const [error, setError] = useState('');
  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      <div className="drafts-note">Drafts are saved in this browser only. They are never automatically sent to anyone.</div>
      {Object.entries(DRAFTS).map(([id, data]) => <DraftCard key={id} id={id} data={data} onError={setError} />)}
    </div>
  );
}
