import React from 'react';

export default function TacticalCard({
  children,
  corners = true,
  gold = false,
  className = '',
  as: Tag = 'section',
  focusable = false,
  tabIndex,
  ...props
}) {
  const classes = [
    'tac-panel',
    'tac-card',
    corners ? 'tac-corners' : '',
    corners && gold ? 'tac-corners-gold' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const resolvedTabIndex = tabIndex ?? (focusable ? 0 : undefined);

  return (
    <Tag
      {...props}
      className={classes}
      tabIndex={resolvedTabIndex}
    >
      {corners && (
        <>
          <span className="tac-corner-bl" aria-hidden="true" />
          <span className="tac-corner-br" aria-hidden="true" />
        </>
      )}
      {children}
    </Tag>
  );
}
