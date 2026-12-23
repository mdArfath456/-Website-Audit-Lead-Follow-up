import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { apiGet } from '../services/api.js';
import ErrorMessage from './ErrorMessage.jsx';

export default function AdminAccess({ onAccessChange, connected }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const savedToken = sessionStorage.getItem('emailAdminToken');
    if (!savedToken) return undefined;
    let active = true;
    setBusy(true);
    apiGet('/email/settings')
      .then(() => {
        if (active) onAccessChange(savedToken);
      })
      .catch((e) => {
        if (!active) return;
        sessionStorage.removeItem('emailAdminToken');
        onAccessChange('');
        setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [onAccessChange]);

  async function connect(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const nextToken = token.trim() || sessionStorage.getItem('emailAdminToken') || '';
    if (!nextToken) {
      setError('Enter the admin token configured as EMAIL_ADMIN_TOKEN on the backend.');
      setBusy(false);
      return;
    }

    sessionStorage.setItem('emailAdminToken', nextToken);
    try {
      await apiGet('/email/settings');
      onAccessChange(nextToken);
      setToken('');
      setNotice('Admin access verified for this browser tab.');
    } catch (e) {
      sessionStorage.removeItem('emailAdminToken');
      onAccessChange('');
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function disconnect() {
    sessionStorage.removeItem('emailAdminToken');
    onAccessChange('');
    setToken('');
    setError('');
    setNotice('Admin access removed from this browser tab.');
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2><KeyRound size={18} /> Admin access</h2>
          <p>{connected
            ? 'An admin token is saved for this browser tab.'
            : 'Enter the backend EMAIL_ADMIN_TOKEN to enable lead management and email actions.'}</p>
        </div>
      </div>
      <form className="lead-form" onSubmit={connect}>
        <label>Admin token
          <input
            type="password"
            autoComplete="current-password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder={connected ? 'Leave blank to verify the saved token' : ''}
          />
        </label>
        <div className="table-actions">
          <button type="submit" disabled={busy}>{busy ? 'Verifying…' : connected ? 'Verify access' : 'Connect'}</button>
          {connected && <button type="button" className="button-secondary" disabled={busy} onClick={disconnect}>Disconnect</button>}
        </div>
      </form>
      <ErrorMessage>{error}</ErrorMessage>
      {notice && <p className="form-hint" role="status">{notice}</p>}
      <p className="form-hint">The token is stored only in this browser tab and is never included in the frontend build.</p>
    </section>
  );
}
