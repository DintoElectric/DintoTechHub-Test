import { useEffect, useRef, useState } from 'react';

export function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · Dinto Tech Hub` : 'Dinto Tech Hub';
  }, [title]);
}

// Open/close state for a popover that also closes on an outside click or Escape.
export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

export const initial = (name) => (name ? String(name).trim().charAt(0).toUpperCase() : '?');
export const titleCase = (name) => (name ? String(name).charAt(0).toUpperCase() + String(name).slice(1) : '');
