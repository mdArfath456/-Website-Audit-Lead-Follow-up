import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { api } from '../services/api.js';
import DataTable from '../components/DataTable.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import SearchInput from '../components/SearchInput.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

export default function AuditHistory() {
  const [audits, setAudits] = useState([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api('/audits').then(setAudits).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, []);
  const rows = useMemo(() => audits.filter((item) =>
    item.websiteUrl.toLowerCase().includes(search.toLowerCase()) && (!status || item.auditStatus === status),
  ), [audits, search, status]);

  if (loading) return <LoadingSpinner label="Loading audit history…" />;
  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      <section className="panel">
        <div className="panel-heading history-heading">
          <div><h2>Audit history</h2><p>{audits.length} saved {audits.length === 1 ? 'audit' : 'audits'}</p></div>
          <Link className="button-link" to="/audit">New audit</Link>
        </div>
        <div className="table-filters">
          <SearchInput placeholder="Search websites…" value={search} onChange={(event) => setSearch(event.target.value)} />
          <select aria-label="Filter audit status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option><option value="COMPLETED">Completed</option><option value="FAILED">Failed</option>
          </select>
        </div>
        <DataTable
          rows={rows}
          emptyTitle="No matching audits"
          emptyDescription="Try a different search or run a new website audit."
          columns={[
            { key: 'websiteUrl', label: 'Website', render: (row) => <Link className="table-primary-link" to={`/audits/${row.id}`}>{row.websiteUrl}</Link> },
            { key: 'pageTitle', label: 'Page title', render: (row) => row.pageTitle || <span className="muted">Not found</span> },
            { key: 'httpStatus', label: 'HTTP status', render: (row) => row.httpStatus || '—' },
            { key: 'auditStatus', label: 'Audit status', render: (row) => <StatusBadge status={row.auditStatus}>{row.auditStatus}</StatusBadge> },
            { key: 'createdAt', label: 'Created date', render: (row) => row.createdAt ? new Date(row.createdAt).toLocaleString() : '—' },
            { key: 'actions', label: 'Actions', render: (row) => <Link className="icon-link" to={`/audits/${row.id}`} aria-label={`View ${row.websiteUrl}`}><ExternalLink size={16} /> View</Link> },
          ]}
        />
      </section>
    </div>
  );
}
