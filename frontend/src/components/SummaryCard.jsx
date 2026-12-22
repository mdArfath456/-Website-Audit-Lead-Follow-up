export default function SummaryCard({ label, value, note, icon: Icon, tone = 'blue' }) {
  return (
    <article className="summary-card">
      <div className={`summary-icon tone-${tone}`}><Icon size={19} /></div>
      <div className="summary-label">{label}</div>
      <div className="summary-value">{value}</div>
      {note && <div className="summary-note">{note}</div>}
    </article>
  );
}
