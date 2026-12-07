// The package's type entry re-exports without file extensions, which this repo's
// NodeNext resolution does not follow. The runtime build does export these components.
declare module "@react-three/postprocessing" {
  import type { ReactNode } from "react";
  export function Bloom(props: {
    intensity?: number;
    luminanceThreshold?: number;
    luminanceSmoothing?: number;
    mipmapBlur?: boolean;
    radius?: number;
  }): ReactNode;
  export function EffectComposer(props: { multisampling?: number; children?: ReactNode }): ReactNode;
}
