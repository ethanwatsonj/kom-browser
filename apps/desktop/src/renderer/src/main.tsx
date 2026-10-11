import { Component, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { App } from "./App";
import "./index.css";

class AppErrorBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : "Something went wrong." };
  }

  render() {
    if (!this.state.message) return this.props.children;
    return (
      <div className="flex h-svh flex-col items-center justify-center gap-3 bg-background p-8 text-sm text-foreground">
        <p>{this.state.message}</p>
        <button type="button" className="underline" onClick={() => this.setState({ message: null })}>
          Try again
        </button>
      </div>
    );
  }
}

function ThemeClass() {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const appearance = document.documentElement.dataset.appearance;
      const dark = appearance === "dark" || (appearance !== "light" && media.matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    media.addEventListener("change", apply);
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-appearance"] });
    return () => {
      media.removeEventListener("change", apply);
      observer.disconnect();
    };
  }, []);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <AppErrorBoundary>
    <TooltipProvider>
      <ThemeClass />
      <App />
      <Toaster />
    </TooltipProvider>
  </AppErrorBoundary>,
);
