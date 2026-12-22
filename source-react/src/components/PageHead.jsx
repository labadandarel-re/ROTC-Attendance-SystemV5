export default function PageHead({ title, children, actions }) {
  return (
    <header className="page-head tac-page-head">
      <div>
        <h1 className="heading-5" tabIndex="-1">{title}</h1>
        {children && <p className="body-6">{children}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
