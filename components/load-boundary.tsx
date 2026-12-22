import { Component, type ReactNode } from "react";

// Part of the app is fetched when it is first needed, which fails when the
// network drops or a new version replaced the files. Without this, React would
// take the whole page down with it.
export class LoadBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
