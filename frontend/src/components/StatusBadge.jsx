export default function StatusBadge({ children, status }) {
  const value = String(status || children || 'unknown').toLowerCase().replace(/[\s_]+/g, '-');
  return <span className={`status-badge status-${value}`}>{children || status}</span>;
}
