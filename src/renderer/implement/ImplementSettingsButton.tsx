export function ImplementSettingsButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button type="button" className="btn" aria-pressed={open} onClick={onClick}>
      Implement settings
    </button>
  );
}
