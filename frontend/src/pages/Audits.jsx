import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, FileSearch, Globe2, ShieldCheck } from 'lucide-react';
import { api } from '../services/api.js';
import ErrorMessage from '../components/ErrorMessage.jsx';

export default function Audits() {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const navigate = useNavigate();

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const audit = await api('/audits', { url });
      setSubmitted(true);
      navigate(`/audits/${audit.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="audit-page">
      <section className="audit-intro">
        <span className="eyebrow"><ShieldCheck size={15} /> BASIC METADATA INSPECTION</span>
        <h2>Understand what your website tells search engines</h2>
        <p>Review key page metadata in seconds. This is a basic inspection, not a full SEO audit or ranking prediction.</p>
      </section>
      <form className="audit-form panel" onSubmit={submit}>
        <label htmlFor="website-url">Website URL</label>
        <div className="url-entry">
          <Globe2 size={19} />
          <input id="website-url" type="url" required placeholder="https://example.com" value={url} onChange={(event) => { setUrl(event.target.value); setSubmitted(false); }} />
          <button type="submit" disabled={busy || submitted}>{busy ? <><span className="button-spinner" /> Auditing…</> : <><FileSearch size={17} /> Audit website <ArrowRight size={16} /></>}</button>
        </div>
        <ErrorMessage>{error}</ErrorMessage>
        <div className="audit-form-note">Only publicly accessible HTTP and HTTPS websites can be checked.</div>
      </form>
      <section className="audit-info-grid">
        <article className="info-card"><span className="info-number">01</span><strong>Page identity</strong><p>Title, canonical URL and first heading.</p></article>
        <article className="info-card"><span className="info-number">02</span><strong>Search snippet</strong><p>Meta description and response status.</p></article>
        <article className="info-card"><span className="info-number">03</span><strong>Social preview</strong><p>Open Graph title and description where available.</p></article>
      </section>
    </div>
  );
}
