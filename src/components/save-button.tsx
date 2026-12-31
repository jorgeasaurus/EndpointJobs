export function SaveButton({ isSaved, onClick }: { isSaved: boolean; onClick: () => void }) {
  return (
    <button
      aria-pressed={isSaved}
      className={`action-button save-button${isSaved ? " is-active" : ""}`}
      type="button"
      onClick={onClick}
    >
      {isSaved ? "Saved" : "Save"}
    </button>
  );
}
