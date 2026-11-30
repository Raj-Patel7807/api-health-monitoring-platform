import { InteractionEffects } from "./app/components/InteractionEffects";
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";

import { App } from "./app/App";
import { getSessionId, subscribeSession } from "./lib/auth";
import "./app/styles.css";
import "./app/product.css";
import "./app/pulse.css";
import "./app/workspace.css";
import "./app/interactions.css";
import "./app/marketing.css";

const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 10_000 } },
});
let sessionId = getSessionId();
subscribeSession(() => {
    const next = getSessionId();
    if (next !== sessionId) {
        sessionId = next;
        queryClient.clear();
    }
});

ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <QueryClientProvider client={queryClient}>
            <BrowserRouter>
                <InteractionEffects />
                <App />
            </BrowserRouter>
        </QueryClientProvider>
    </React.StrictMode>,
);
