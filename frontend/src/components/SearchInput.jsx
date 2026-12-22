import { Search } from 'lucide-react';

export default function SearchInput(props) {
  return <label className="search-field"><Search size={17} /><input {...props} type="search" /></label>;
}
