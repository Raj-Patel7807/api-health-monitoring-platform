import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { listIncidents } from "../../lib/incidentsApi";

async function loadWeek(start: number) {
    const days = Array.from({ length: 7 }, (_, i) => {
        const date = new Date(start);
        date.setDate(date.getDate() + i);
        return { date, count: 0 };
    });
    const seen = new Set<string>();
    for (let page = 1; ; page++) {
        const response = await listIncidents({ page, pageSize: 100 });
        for (const incident of response.items) {
            if (seen.has(incident.id)) continue;
            seen.add(incident.id);
            const opened = new Date(incident.opened_at);
            opened.setHours(0, 0, 0, 0);
            const bucket = days.find(
                (day) => day.date.valueOf() === opened.valueOf(),
            );
            if (bucket) bucket.count++;
        }
        // The service paginates by opening time, newest first.
        if (
            page * 100 >= response.total ||
            response.items.length < 100 ||
            response.items.some((i) => Date.parse(i.opened_at) < start)
        )
            return days;
    }
}

export function IncidentWeek() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
    const first = start.valueOf();
    const { data, isError, refetch } = useQuery({
        queryKey: ["incident-week", first],
        queryFn: () => loadWeek(first),
        refetchInterval: 30000,
    });
    const [selected, setSelected] = useState(6);
    if (!data)
        return (
            <p className="week-note">
                {isError ? (
                    <>
                        <span>Could not load incident activity.</span>{" "}
                        <button onClick={() => void refetch()}>Retry</button>
                    </>
                ) : (
                    "Loading incident activity…"
                )}
            </p>
        );
    const peak = Math.max(1, ...data.map((d) => d.count));
    const current = data[selected];
    return (
        <div className="incident-week">
            <div
                className="week-bars"
                aria-label="Incident openings over seven local calendar days"
            >
                {data.map((day, i) => (
                    <button
                        type="button"
                        key={day.date.valueOf()}
                        onClick={() => setSelected(i)}
                        onFocus={() => setSelected(i)}
                        onPointerEnter={(e) => {
                            if (e.pointerType === "mouse") setSelected(i);
                        }}
                        aria-pressed={selected === i}
                        aria-label={
                            day.date.toLocaleDateString() +
                            ": " +
                            day.count +
                            " incident openings"
                        }
                    >
                        <span>
                            <i
                                style={{
                                    height:
                                        day.count === 0
                                            ? "2px"
                                            : Math.max(
                                                  5,
                                                  (day.count / peak) * 100,
                                              ) + "%",
                                }}
                                data-empty={day.count === 0}
                            />
                        </span>
                        <small>
                            {day.date.toLocaleDateString(undefined, {
                                weekday: "short",
                            })}
                        </small>
                    </button>
                ))}
            </div>
            <p className="week-note" aria-live="polite">
                {current.date.toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                })}{" "}
                · {current.count}{" "}
                {current.count === 1 ? "incident opened" : "incidents opened"}
            </p>
            {isError && (
                <p>
                    Activity refresh failed.{" "}
                    <button onClick={() => void refetch()}>Retry</button>
                </p>
            )}
        </div>
    );
}
