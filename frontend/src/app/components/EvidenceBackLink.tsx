import { Link, useLocation, useNavigate } from "react-router-dom";

export function EvidenceBackLink({
    collection,
}: {
    collection: "incidents" | "monitors";
}) {
    const { state } = useLocation();
    const navigate = useNavigate();
    const fromDashboard = state?.source === "dashboard";
    const fromIncident =
        collection === "monitors" && typeof state?.incidentId === "string";
    const fromList = typeof state?.listSearch === "string";
    const destination = fromDashboard
        ? "/dashboard"
        : fromIncident
          ? "/incidents/" + encodeURIComponent(state.incidentId)
          : "/" +
            collection +
            (fromList && state.listSearch ? "?" + state.listSearch : "");
    const label = fromDashboard
        ? "dashboard"
        : fromIncident
          ? "incident"
          : collection;
    return (
        <Link
            className="monitors-back-link"
            to={destination}
            onClick={(event) => {
                if (
                    (fromList || fromDashboard || fromIncident) &&
                    event.button === 0 &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey &&
                    !event.shiftKey
                ) {
                    event.preventDefault();
                    navigate(-1);
                }
            }}
        >
            ← Back to {label}
        </Link>
    );
}
