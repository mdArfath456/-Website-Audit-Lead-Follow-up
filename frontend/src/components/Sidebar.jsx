import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity, FileSearch, FolderClock, LayoutDashboard, Mail, Menu, MessageSquareText, PencilLine, Wallet, X,
} from 'lucide-react';

const links = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/audit', label: 'Website Audit', icon: FileSearch },
  { to: '/history', label: 'Audit History', icon: FolderClock },
  { to: '/leads', label: 'Leads', icon: MessageSquareText },
  { to: '/emails', label: 'Outreach', icon: Mail },
  { to: '/orders', label: 'Orders & Payments', icon: Wallet },
  { to: '/drafts', label: 'Marketing Drafts', icon: PencilLine },
  { to: '/activity', label: 'Activity Log', icon: Activity },
];

export default function Sidebar() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  return (
    <>
      <button className="mobile-menu" type="button" aria-label="Toggle navigation" onClick={() => setOpen(!open)}>
        {open ? <X size={20} /> : <Menu size={20} />}
      </button>
      {open && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <NavLink to="/" className="brand" onClick={() => setOpen(false)}>
          <span className="brand-mark"><FileSearch size={20} /></span>
          <span><strong>Website Audit</strong><small>Lead follow-up</small></span>
        </NavLink>
        <div className="nav-section-label">WORKSPACE</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {links.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)} className={({ isActive }) => `nav-link${isActive || (to === '/audit' && pathname.startsWith('/audits/')) ? ' active' : ''}`}>
              <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile-avatar">WA</div>
          <div className="profile-copy"><strong>Workspace</strong><small>Local demo</small></div>
          <span className="version">v1.0</span>
        </div>
      </aside>
    </>
  );
}
