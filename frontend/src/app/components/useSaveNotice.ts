import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { UseToastReturn } from "./useToast";

export function useSaveNotice(addToast: UseToastReturn["addToast"]) {
    const location = useLocation();
    const navigate = useNavigate();
    const lastShown = useRef<string>();
    const message = location.state?.saveNotice;
    useEffect(() => {
        if (typeof message !== "string" || lastShown.current === location.key)
            return;
        lastShown.current = location.key;
        addToast(message, "success");
        void navigate(location.pathname + location.search, {
            replace: true,
            state: null,
            preventScrollReset: true,
        });
    }, [
        message,
        addToast,
        location.key,
        location.pathname,
        location.search,
        navigate,
    ]);
}
