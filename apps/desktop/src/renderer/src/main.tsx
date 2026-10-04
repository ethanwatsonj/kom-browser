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
    const apply = () => document.documentElement.classList.toggle("dark", media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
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
