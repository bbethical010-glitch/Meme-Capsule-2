import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering failure.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("AppErrorBoundary caught error:", error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        role="alert"
        aria-live="assertive"
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          background: "#121212",
          color: "#f5f5f7",
        }}
      >
        <section
          style={{
            maxWidth: "520px",
            width: "100%",
            background: "#1c1b1b",
            border: "2px solid #ff3b30",
            boxShadow: "6px 6px 0px #f4c300",
            padding: "28px",
          }}
        >
          <p style={{ margin: "0 0 8px", fontSize: "12px", letterSpacing: "0.14em", color: "#ff3b30", fontWeight: 700 }}>
            500 · RUNTIME ERROR
          </p>
          <h1 style={{ margin: "0 0 12px", fontFamily: "Anton, sans-serif", fontSize: "32px", color: "#f4c300", letterSpacing: "0.02em" }}>
            SOMETHING BROKE
          </h1>
          <p style={{ margin: "0 0 20px", fontSize: "14px", color: "#d4d4d8", fontFamily: "monospace", wordBreak: "break-word" }}>
            {this.state.message}
          </p>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                background: "#f4c300",
                color: "#121212",
                border: "2px solid #121212",
                padding: "10px 18px",
                fontFamily: "Anton, sans-serif",
                fontSize: "14px",
                cursor: "pointer",
              }}
            >
              RELOAD WORKBENCH
            </button>
            <a
              href="/"
              style={{
                background: "#262626",
                color: "#f5f5f7",
                border: "2px solid #9b30ff",
                padding: "10px 18px",
                fontFamily: "Anton, sans-serif",
                fontSize: "14px",
                textDecoration: "none",
              }}
            >
              RETURN TO PORTAL
            </a>
          </div>
        </section>
      </main>
    );
  }
}

export function RouteLoadingState({ label = "LOADING WORKBENCH..." }: { label?: string }) {
  return (
    <main
      role="status"
      aria-live="polite"
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "24px",
        background: "#121212",
        color: "#f4c300",
        fontFamily: "Anton, sans-serif",
        letterSpacing: "0.08em",
      }}
    >
      {label}
    </main>
  );
}

export function NotFoundPage({ path }: { path: string }) {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "24px",
        background: "#121212",
        color: "#f5f5f7",
      }}
    >
      <section
        aria-labelledby="not-found-title"
        style={{
          maxWidth: "520px",
          width: "100%",
          background: "#1c1b1b",
          border: "2px solid #9b30ff",
          boxShadow: "6px 6px 0px #f4c300",
          padding: "28px",
        }}
      >
        <p style={{ margin: "0 0 8px", fontSize: "12px", letterSpacing: "0.14em", color: "#9b30ff", fontWeight: 700 }}>
          404 · ROUTE NOT FOUND
        </p>
        <h1 id="not-found-title" style={{ margin: "0 0 12px", fontFamily: "Anton, sans-serif", fontSize: "34px", color: "#f4c300" }}>
          EMPTY CAPSULE
        </h1>
        <p style={{ margin: "0 0 20px", fontSize: "14px", color: "#d4d4d8" }}>
          No workbench exists at <code style={{ color: "#f4c300" }}>{path}</code>.
        </p>
        <a
          href="/"
          style={{
            display: "inline-block",
            background: "#f4c300",
            color: "#121212",
            border: "2px solid #121212",
            padding: "10px 18px",
            fontFamily: "Anton, sans-serif",
            fontSize: "14px",
            textDecoration: "none",
          }}
        >
          GO TO INTERNAL PORTAL
        </a>
      </section>
    </main>
  );
}
