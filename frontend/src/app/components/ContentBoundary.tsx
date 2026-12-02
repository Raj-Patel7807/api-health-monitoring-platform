import { Component, type ReactNode } from "react";
import { ErrorNotice } from "./PageFeedback";

export class ContentBoundary extends Component<
    { children: ReactNode; widget?: boolean },
    { failed: boolean }
> {
    state = { failed: false };
    static getDerivedStateFromError() {
        return { failed: true };
    }
    render() {
        if (this.state.failed)
            return (
                <ErrorNotice
                    title={
                        this.props.widget
                            ? "This panel couldn’t load."
                            : "This page couldn’t load."
                    }
                    description="Try again to reload it."
                    onRetry={() =>
                        this.props.widget
                            ? this.setState({ failed: false })
                            : window.location.reload()
                    }
                />
            );
        return this.props.children;
    }
}
