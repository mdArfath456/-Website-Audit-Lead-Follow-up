import { useLocation } from 'react-router-dom';
import { UserRound } from 'lucide-react';

const pages = [
  { match: '/', title: 'Overview', description: 'A quick view of your audit workspace.' },
  { match: '/audit', title: 'Website Audit', description: 'Inspect the metadata of a public website.' },
  { match: '/history', title: 'Audit History', description: 'Review previous website metadata audits.' },
  { match: '/leads', title: 'Leads', description: 'Manage lead records and email consent.' },
  { match: '/emails', title: 'Outreach', description: 'Manage follow-up communication and review delivery status.' },
  { match: '/orders', title: 'Orders & Payments', description: 'Manage Extended Audit orders and payment status.' },
  { match: '/drafts', title: 'Marketing Drafts', description: 'Edit outreach copy before using it.' },
  { match: '/activity', title: 'Activity Log', description: 'A timeline of recent workspace changes.' },
];

export default function Header() {
  const { pathname } = useLocation();
  const page = pages.find((item) => item.match === pathname) || (
    pathname.startsWith('/audits/') || pathname.startsWith('/emails/') || pathname === '/payment/return' || pathname === '/payment/result'
      ? { title: pathname.startsWith('/emails/') ? 'Message details' : 'Audit details', description: pathname.startsWith('/emails/') ? 'Review a follow-up submission and delivery status.' : 'Website results and related follow-up.' }
      : pages[0]
  );
  return (
    <header className="topbar">
      <div>
        <div className="breadcrumb">Workspace <span>/</span> {page.title}</div>
        <h1>{page.title}</h1>
        <p>{page.description}</p>
      </div>
      <div className="topbar-user" title="Local demo workspace"><UserRound size={18} /></div>
    </header>
  );
}
