import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Physics } from "@react-three/rapier";
import RAPIER from "@dimforge/rapier3d-compat";
import wasmUrl from "../../node_modules/@dimforge/rapier3d-compat/rapier_wasm3d_bg.wasm?url";

const PhysicsLive = createContext(false);

/** True once Rapier has its wasm. Callers should tween pieces until then. */
export function usePhysicsLive() {
  return useContext(PhysicsLive);
}

let booting: Promise<void> | null = null;

function bootRapier() {
  // The published compat build points its default wasm URL at a stripped base.
  // Pass the real file, which Vite emits next to the stage bundle.
  booting ??= (RAPIER.init as (src?: string) => Promise<void>)(wasmUrl);
  return booting;
}

/** Rapier wrapper. Reduced-effects mode skips the world and the caller tweens pieces instead. */
export function PhysicsStage({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    bootRapier().then(() => {
      if (current) setLive(true);
    }).catch(() => {
      if (current) setLive(false);
    });
    return () => {
      current = false;
    };
  }, [enabled]);
  if (!enabled || !live) return <PhysicsLive.Provider value={false}>{children}</PhysicsLive.Provider>;
  return (
    <PhysicsLive.Provider value={true}>
      <Physics gravity={[0, -32, 0]} timeStep={1 / 60}>
        {children}
      </Physics>
    </PhysicsLive.Provider>
  );
}
