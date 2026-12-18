import { useEffect, useRef, type ReactNode } from "react";

type DrawerProps = {
  title: string;
  onClose: () => void;
  children: ReactNode;
};

export function Drawer({ title, onClose, children }: DrawerProps) {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    root.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  return (
    <aside
      ref={root}
      className="drawer"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="drawer-head">
        <h2>{title}</h2>
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="drawer-body">{children}</div>
    </aside>
  );
}
