import { Component, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

const scenes: Record<string, () => Promise<{ default: () => ReactNode }>> = {
  "connect-four": () => import("./games/ConnectFourScene.tsx"),
};

class Boundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message || "The 3D table failed to start." };
  }
  render() {
    if (this.state.error) return createElement("p", { style: { color: "#fff7fb", fontFamily: "Nunito, sans-serif", padding: 24 } }, this.state.error);
    return this.props.children;
  }
}

const host = document.getElementById("jflo-stage");
if (host) {
  const game = host.dataset.game || "";
  const load = scenes[game];
  const root = createRoot(host);
  const note = (text: string) => createElement("p", { style: { color: "#fff7fb", fontFamily: "Nunito, sans-serif", padding: 24 } }, text);
  if (!load) root.render(note("This page has no 3D game."));
  else {
    root.render(note("Loading table…"));
    load()
      .then((mod) => {
        const Scene = mod.default;
        root.render(createElement(Boundary, null, createElement(Scene)));
      })
      .catch((err: unknown) => {
        root.render(note(err instanceof Error ? err.message : "The 3D table failed to load."));
      });
  }
}
