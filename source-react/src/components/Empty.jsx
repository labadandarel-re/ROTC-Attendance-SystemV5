// A composed empty state: what is missing, why it matters, and the next step.
export default function Empty({ title, children, action }) {
  return (
    <div className="empty tac-empty">
      <p className="title-4" style={{ color: 'var(--ink)' }}>{title}</p>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
