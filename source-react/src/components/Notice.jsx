import Icon from './Icon.jsx';

const icons = { success: 'checkCircle', error: 'warning', info: 'info', warn: 'warning' };

// A calm, specific message with an icon and text. Errors use role="alert", everything else role="status".
export default function Notice({ type = 'info', title, children, onDismiss, className = '' }) {
  return (
    <div className={`notice tac-notice notice-${type} ${className}`.trim()} role={type === 'error' ? 'alert' : 'status'}>
      <Icon name={icons[type]} size={18} weight="fill" />
      <div>
        {title && <p className="notice-title">{title}</p>}
        {children && <p>{children}</p>}
      </div>
      {onDismiss && (
        <button type="button" className="btn btn-quiet btn-sm icon-btn" onClick={onDismiss} aria-label="Dismiss message">
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
