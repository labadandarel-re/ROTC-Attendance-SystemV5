import Icon from './Icon.jsx';

export default function SearchBox({ value, onChange, placeholder, label }) {
  return (
    <div className="search tac-search">
      <Icon name="search" size={16} />
      <input type="search" aria-label={label || placeholder} placeholder={placeholder} value={value} onChange={onChange} />
    </div>
  );
}
