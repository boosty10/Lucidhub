import { useEffect } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import type { ReactNode } from "react";
import type { StageProfile } from "./perf.ts";

function ResponsiveCamera({ coarse }: { coarse: boolean }) {
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    const apply = () => {
      const narrow = window.innerWidth < 800;
      camera.position.set(0, narrow ? 8.4 : 6.6, narrow ? 12.4 : 10.2);
      camera.lookAt(0, 2.4, 0);
    };
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [camera]);
  return <OrbitControls enablePan={false} enableRotate={!coarse} minDistance={7} maxDistance={16} maxPolarAngle={Math.PI / 2.05} target={[0, 2.4, 0]} makeDefault />;
}

export function GameStage({ profile, children }: { profile: StageProfile; children: ReactNode }) {
  return (
    <Canvas
      dpr={profile.dpr}
      shadows={!profile.reduced}
      gl={{ antialias: !profile.reduced, powerPreference: "high-performance", alpha: false }}
      camera={{ fov: profile.coarse ? 46 : 38, near: 0.1, far: 40, position: [0, 6.6, 10.2] }}
      style={{ width: "100%", height: "100%", touchAction: "none" }}
    >
      <color attach="background" args={["#07010c"]} />
      <ambientLight intensity={0.48} />
      <directionalLight
        position={[4, 10, 6]}
        intensity={2.4}
        color="#fff4fb"
        castShadow={!profile.reduced}
        shadow-mapSize-width={profile.reduced ? 256 : 1024}
        shadow-mapSize-height={profile.reduced ? 256 : 1024}
      />
      <pointLight position={[-5, 5, 4]} intensity={12} color="#ff2d8d" distance={20} />
      <pointLight position={[5, 4, 2]} intensity={8} color="#f5c451" distance={16} />
      <ResponsiveCamera coarse={profile.coarse || profile.reduced} />
      {children}
      {profile.reduced ? null : (
        <EffectComposer multisampling={0}>
          <Bloom intensity={0.32} luminanceThreshold={0.72} mipmapBlur />
        </EffectComposer>
      )}
    </Canvas>
  );
}
