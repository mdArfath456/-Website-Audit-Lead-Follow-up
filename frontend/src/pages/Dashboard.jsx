import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, CheckCircle2, FileSearch, Users, Wallet } from 'lucide-react';
import { api } from '../services/api.js';
import DataTable from '../components/DataTable.jsx';
import EmptyState from '../components/EmptyState.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import SummaryCard from '../components/SummaryCard.jsx';

const date = (value) => value ? new Date(value).toLocaleDateString() : '—';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([api('/audits'), api('/leads'), api('/orders'), api('/activity')])
      .then(([audits, leads, orders, activity]) => setData({ audits, leads, orders, activity }))
      .catch((e) => setError(e.message));
  }, []);

  if (!data && !error) return <LoadingSpinner label="Loading workspace…" />;
  const audits = data?.audits || [];
  const leads = data?.leads || [];
  const orders = data?.orders || [];
  const activity = data?.activity || [];
  const rows = audits.slice(0, 5).map((audit) => ({ ...audit, id: audit.id }));

  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      <section className="summary-grid">
        <SummaryCard label="Total website audits" value={audits.length} note="All saved audits" icon={FileSearch} tone="blue" />
        <SummaryCard label="Successful audits" value={audits.filter((a) => a.auditStatus === 'COMPLETED').length} note="Completed inspections" icon={CheckCircle2} tone="green" />
        <SummaryCard label="Total leads" value={leads.length} note="Fictional test contacts" icon={Users} tone="purple" />
        <SummaryCard label="Paid extended audits" value={orders.filter((o) => o.orderStatus === 'PAID').length} note="Verified order status" icon={Wallet} tone="amber" />
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div><h2>Recent website audits</h2><p>Latest audits saved in this workspace</p></div>
          <Link className="text-link" to="/history">View history <ArrowRight size={15} /></Link>
        </div>
        <DataTable
          rows={rows}
          emptyTitle="No website audits yet"
          emptyDescription="Run an audit to see the results and history here."
          columns={[
            { key: 'websiteUrl', label: 'Website', render: (row) => <Link className="table-primary-link" to={`/audits/${row.id}`}>{row.websiteUrl}</Link> },
            { key: 'pageTitle', label: 'Page title', render: (row) => row.pageTitle || <span className="muted">Not found</span> },
            { key: 'httpStatus', label: 'HTTP status', render: (row) => row.httpStatus || '—' },
            { key: 'auditStatus', label: 'Status', render: (row) => <StatusBadge status={row.auditStatus}>{row.auditStatus}</StatusBadge> },
            { key: 'createdAt', label: 'Created', render: (row) => date(row.createdAt) },
          ]}
        />
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div><h2>Recent activity</h2><p>Latest changes and provider attempts</p></div>
          <Link className="text-link" to="/activity">Activity log <ArrowRight size={15} /></Link>
        </div>
        {activity.length === 0 ? <EmptyState title="No activity yet" description="Your recent audits and follow-up actions will appear here." /> : (
          <div className="activity-list compact">
            {activity.slice(0, 5).map((item) => (
              <div className="activity-row" key={`${item.type}-${item.id}-${item.at}`}>
                <span className="activity-icon"><Activity size={16} /></span>
                <div className="activity-copy"><strong>{item.type}</strong><span>{new Date(item.at).toLocaleString()}</span></div>
                <StatusBadge status={item.status}>{item.status}</StatusBadge>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
