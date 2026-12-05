import { Component, type ReactNode } from 'react';

/** Catches render crashes and offers a reload instead of a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 bg-white px-6 text-center">
        <h1 className="text-lg font-semibold">Something went wrong</h1>
        <p className="text-sm text-slate-500">Your homes are saved on this device.</p>
        <code className="rounded-lg bg-slate-100 p-3 text-left text-xs break-words text-slate-700">{this.state.error.message}</code>
        <button className="rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white" onClick={() => location.reload()}>
          Reload app
        </button>
      </div>
    );
  }
}
