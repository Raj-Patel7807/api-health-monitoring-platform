import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { getSessionId } from "../../lib/auth";
import { getMe } from "../../lib/authApi";
import { listChannels } from "../../lib/channelsApi";
import { listMembers } from "../../lib/membersApi";
import { ErrorNotice } from "./PageFeedback";

export function SetupChecklist({ monitorCount }: { monitorCount: number }) {
    const session = getSessionId();
    const { data: user } = useQuery({
        queryKey: ["auth", "me", session],
        queryFn: getMe,
        enabled: !!session,
        staleTime: 300000,
    });
    const [closed, setClosed] = useState(false);
    const team = user?.team;
    const key = team ? "pulseswitch:setup:" + team.id : null;
    let dismissed = closed;
    try {
        dismissed ||= !!key && localStorage.getItem(key) === "true";
    } catch {
        /* Available for the current visit. */
    }
    const admin = team?.role === "admin";
    const canWrite = admin || team?.role === "operator";
    const channels = useQuery({
        queryKey: ["channels"],
        queryFn: () => listChannels(),
        enabled: !!key && canWrite && !dismissed,
    });
    const members = useQuery({
        queryKey: ["team", "members"],
        queryFn: listMembers,
        enabled: !!key && admin && !dismissed,
    });
    if (!key || !canWrite || dismissed) return null;
    const steps = [
        {
            label: "Add an endpoint",
            done: monitorCount > 0,
            to: "/monitors/new",
        },
        {
            label: "Set up an alert channel",
            done: channels.data?.items?.some((channel) => channel.is_enabled),
            to: "/channels/new",
        },
        ...(admin
            ? [
                  {
                      label: "Add a teammate",
                      done: members.data?.items
                          ? members.data.items.length > 1
                          : undefined,
                      to: "/members",
                  },
              ]
            : []),
    ];
    const completed = steps.filter((s) => s.done).length;
    if (completed === steps.length) return null;
    return (
        <section className="setup-checklist" aria-labelledby="setup-heading">
            <header>
                <div>
                    <h2 id="setup-heading">Set up your workspace</h2>
                    <p>
                        {completed} of {steps.length} steps complete
                    </p>
                </div>
                <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                        setClosed(true);
                        try {
                            if (key) localStorage.setItem(key, "true");
                        } catch {
                            /* The current session stays dismissed. */
                        }
                    }}
                >
                    Dismiss checklist
                </button>
            </header>
            {channels.isError || members.isError ? (
                <ErrorNotice
                    title="Some setup steps couldn’t load."
                    onRetry={() => {
                        if (channels.isError) void channels.refetch();
                        if (members.isError) void members.refetch();
                    }}
                />
            ) : null}
            <ol>
                {steps.map((s) => (
                    <li key={s.to} data-done={s.done}>
                        <span aria-hidden="true">
                            {s.done ? "✓" : s.done === undefined ? "·" : "○"}
                        </span>
                        {s.done ? (
                            <span>
                                {s.label}
                                <span className="pulse-sr-only"> complete</span>
                            </span>
                        ) : (
                            <Link to={s.to}>
                                {s.label} <span aria-hidden="true">↗</span>
                            </Link>
                        )}
                    </li>
                ))}
            </ol>
        </section>
    );
}
