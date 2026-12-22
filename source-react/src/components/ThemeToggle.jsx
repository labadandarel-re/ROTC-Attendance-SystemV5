import Icon from './Icon.jsx';

export default function ThemeToggle({ theme, onToggle, className = '' }) {
  const nextTheme = theme === 'light' ? 'dark' : 'light';
  return (
    <button
      type="button"
      className={`btn btn-quiet tac-theme-toggle ${className}`.trim()}
      onClick={onToggle}
      aria-label={`Switch to ${nextTheme} mode`}
    >
      <Icon name={theme === 'light' ? 'moon' : 'sun'} size={18} />
      <span>{theme === 'light' ? 'Dark mode' : 'Light mode'}</span>
    </button>
  );
}
