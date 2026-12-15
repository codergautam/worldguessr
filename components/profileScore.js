// Reserve the final number's width while ELO rolls. Use the same scale for
// both scores, fitting longer values (including separators) inside the card.
export function ProfileScore({ value, shown = value, unit }) {
    const formatted = value?.toLocaleString() ?? '—';
    return (
        <div className="profile-score" style={{ '--digits': formatted.length }}>
            <span>
                <span>{shown?.toLocaleString() ?? '—'}</span>
                <span aria-hidden="true">{formatted}</span>
            </span>
            <small>{unit}</small>
        </div>
    );
}
