import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import DataTable from '../components/DataTable.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import LoadingSpinner from '../components/LoadingSpinner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

const description = (item) => {
  if (item.type === 'Audit') return 'Website metadata audit';
  if (item.type === 'Lead created') return 'New lead added';
  if (item.type === 'WhatsApp attempt') return 'WhatsApp template attempt';
  if (item.type === 'Order created') return 'Extended Website Audit order created';
  if (item.type === 'Payment initialized') return `Payment initialized (${item.mode || 'provider'})`;
  if (item.type === 'Payment status updated') return 'Payment state verified or simulated';
  return item.type;
};

export default function Activity() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => { api('/activity').then(setItems).catch((e) => setError(e.message)).finally(() => setLoading(false)); }, []);
  if (loading) return <LoadingSpinner label="Loading activity…" />;
  return (
    <div className="page-stack">
      <ErrorMessage>{error}</ErrorMessage>
      <section className="panel">
        <div className="panel-heading"><div><h2>Activity log</h2><p>Audits, leads, message attempts, orders and payment state.</p></div></div>
        <DataTable rows={items.map((item, index) => ({ ...item, id: `${item.type}-${item.id}-${index}` }))} emptyTitle="No activity recorded" emptyDescription="New workspace events will appear here." columns={[
          { key: 'type', label: 'Activity', render: (item) => <strong className="table-main">{item.type}</strong> },
          { key: 'description', label: 'Description', render: description },
          { key: 'link', label: 'Related record', render: (item) => <Link className="icon-link" to={item.link}>View record</Link> },
          { key: 'status', label: 'Status', render: (item) => <div className="table-actions"><StatusBadge status={item.status}>{item.status}</StatusBadge>{item.mode && <StatusBadge status={item.mode}>{item.mode}</StatusBadge>}</div> },
          { key: 'at', label: 'Date and time', render: (item) => new Date(item.at).toLocaleString() },
        ]} />
      </section>
    </div>
  );
}
