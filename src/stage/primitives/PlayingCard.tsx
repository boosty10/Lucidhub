import { useSpring, animated } from "@react-spring/three";
import { cardBackTexture, cardFaceTexture } from "./textures.ts";

export function PlayingCard({
  rank = "A",
  suit = "♥",
  faceUp = false,
  position = [0, 0, 0] as [number, number, number],
}: {
  rank?: string;
  suit?: string;
  faceUp?: boolean;
  position?: [number, number, number];
}) {
  const front = cardFaceTexture(rank, suit);
  const back = cardBackTexture();
  const spring = useSpring({
    rot: faceUp ? 0 : Math.PI,
    x: position[0],
    y: position[1],
    z: position[2],
    config: { tension: 170, friction: 18 },
  });
  return (
    <animated.group rotation-y={spring.rot} position-x={spring.x} position-y={spring.y} position-z={spring.z}>
      <mesh position={[0, 0, 0.012]} castShadow>
        <planeGeometry args={[0.86, 1.22]} />
        <meshStandardMaterial map={front} roughness={0.45} metalness={0.05} />
      </mesh>
      <mesh position={[0, 0, -0.012]} rotation={[0, Math.PI, 0]} castShadow>
        <planeGeometry args={[0.86, 1.22]} />
        <meshStandardMaterial map={back} roughness={0.55} metalness={0.1} />
      </mesh>
      <mesh>
        <boxGeometry args={[0.86, 1.22, 0.02]} />
        <meshStandardMaterial color="#f4d7e6" />
      </mesh>
    </animated.group>
  );
}
