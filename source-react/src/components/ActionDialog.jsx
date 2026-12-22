import { useEffect, useId, useRef, useState } from 'react';
import Icon from './Icon.jsx';

/** Accessible in-app confirmation, reason-entry, and information dialog. */
export default function ActionDialog({ dialog, onClose }) {
  const titleId = useId();
  const messageId = useId();
  const inputId = useId();
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);
  const closeDialogRef = useRef(null);
  closeDialogRef.current = () => {
    dialog?.onCancel?.();
    onClose?.();
  };
  const [value, setValue] = useState('');
  const [validation, setValidation] = useState('');

  useEffect(() => {
    setValue(dialog?.initialValue || '');
    setValidation('');
  }, [dialog]);


  useEffect(() => {
    if (!dialog) {
      const previous = returnFocusRef.current;
      returnFocusRef.current = null;
      if (previous?.isConnected) previous.focus?.();
      return undefined;
    }
    if (!returnFocusRef.current?.isConnected) returnFocusRef.current = document.activeElement;
    const panel = dialogRef.current;
    const focusable = () => Array.from(panel?.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
    ) || []).filter((element) => element.getClientRects().length > 0);
    const first = focusable()[0];
    (dialog.type === 'prompt' ? panel?.querySelector('textarea, input') : first)?.focus();

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDialogRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        panel?.focus();
        return;
      }
      const start = items[0];
      const end = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === start || !panel?.contains(document.activeElement))) {
        event.preventDefault();
        end.focus();
      } else if (!event.shiftKey && (document.activeElement === end || !panel?.contains(document.activeElement))) {
        event.preventDefault();
        start.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dialog]);

  if (!dialog) return null;

  const isPrompt = dialog.type === 'prompt';
  const isInfo = dialog.type === 'info';
  const close = () => closeDialogRef.current?.();
  const submit = (event) => {
    event.preventDefault();
    if (isPrompt) {
      const minLength = Number(dialog.minLength || 0);
      if (dialog.required !== false && !value.trim()) {
        setValidation(dialog.requiredMessage || 'Please enter a response.');
        return;
      }
      if (value.trim().length < minLength) {
        setValidation(dialog.minLengthMessage || `Enter at least ${minLength} characters.`);
        return;
      }
    }
    onClose?.();
    dialog.onConfirm?.(isPrompt ? value.trim() : undefined);
  };

  return (
    <div
      className="tac-overlay tac-action-overlay"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <section
        ref={dialogRef}
        className="tac-modal tac-action-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        tabIndex={-1}
      >
        <div className="tac-action-heading">
          <span className={`tac-action-icon ${dialog.tone === 'danger' ? 'is-danger' : ''}`} aria-hidden="true">
            <Icon name={isInfo ? 'info' : dialog.type === 'prompt' ? 'edit' : dialog.tone === 'danger' ? 'warning' : 'shield'} size={19} />
          </span>
          <div>
            <p className="tac-eyebrow">{dialog.eyebrow || 'ADSSU ROTC · SYSTEM NOTICE'}</p>
            <h2 id={titleId}>{dialog.title || (isInfo ? 'Information' : 'Confirm action')}</h2>
          </div>
        </div>
        <p id={messageId} className="tac-action-message">{dialog.message}</p>
        {dialog.details && <pre className="tac-action-details">{dialog.details}</pre>}
        <form onSubmit={submit}>
          {isPrompt && (
            <div className="tac-action-field">
              <label htmlFor={inputId}>{dialog.inputLabel || 'Reason'}</label>
              <textarea
                id={inputId}
                className="tac-textarea"
                rows={3}
                value={value}
                onChange={(event) => { setValue(event.target.value); setValidation(''); }}
                placeholder={dialog.inputPlaceholder || 'Enter a reason'}
                required={dialog.required !== false}
                aria-invalid={validation ? 'true' : undefined}
                aria-describedby={validation ? `${inputId}-error` : undefined}
              />
              {validation && <p id={`${inputId}-error`} className="tac-action-validation" role="alert">{validation}</p>}
            </div>
          )}
          <div className="tac-action-buttons">
            {!isInfo && <button type="button" className="tac-btn tac-btn-ghost" onClick={close}>{dialog.cancelLabel || 'Cancel'}</button>}
            <button type="submit" className={`tac-btn ${dialog.tone === 'danger' ? 'tac-btn-danger' : 'tac-btn-primary'}`}>
              {dialog.confirmLabel || (isInfo ? 'Done' : isPrompt ? 'Submit reason' : 'Confirm')}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
