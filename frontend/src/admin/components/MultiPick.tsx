import { useEffect, useId, useRef, useState } from "react";

// A "pick several" box, like the one on WooCommerce's export screen: nothing picked shows a grey line such as
// "Export all columns" (meaning: all of them); picking shows what was picked. Opens a list of tick boxes.

export type PickOption = { value: string; label: string };

export function MultiPick({
  label,
  options,
  value,
  onChange,
  placeholder,
}: {
  /** What the box is for, said to screen readers. */
  label: string;
  options: PickOption[];
  value: string[];
  onChange: (value: string[]) => void;
  /** Shown while nothing is picked. */
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Closes when you click anywhere else or press Escape.
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const picked = options.filter((option) => value.includes(option.value));
  const toggle = (optionValue: string) => onChange(value.includes(optionValue) ? value.filter((entry) => entry !== optionValue) : [...value, optionValue]);

  return (
    <div className="multipick" ref={root}>
      <button type="button" className="multipick-box" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen((current) => !current)}>
        {picked.length === 0 ? (
          <span className="multipick-placeholder">{placeholder}</span>
        ) : (
          picked.map((option) => (
            <span key={option.value} className="multipick-chip">
              {option.label}
            </span>
          ))
        )}
        <svg className="multipick-caret" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="multipick-panel" id={listId} role="group" aria-label={label}>
          <div className="multipick-tools">
            <button type="button" className="link-button" onClick={() => onChange(options.map((option) => option.value))}>
              Select all
            </button>
            <button type="button" className="link-button" onClick={() => onChange([])}>
              Clear
            </button>
          </div>
          <ul>
            {options.map((option) => (
              <li key={option.value}>
                <label>
                  <input type="checkbox" checked={value.includes(option.value)} onChange={() => toggle(option.value)} /> {option.label}
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
