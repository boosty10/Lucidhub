import { useSpring, animated } from "@react-spring/three";

/** A casino chip built from cylinders. No texture download. */
export function Chip({
  color = "#ff2d8d",
  position = [0, 0, 0] as [number, number, number],
}: {
  color?: string;
  position?: [number, number, number];
}) {
  const spring = useSpring({
    x: position[0],
    y: position[1],
    z: position[2],
    config: { tension: 180, friction: 16 },
  });
  return (
    <animated.group position-x={spring.x} position-y={spring.y} position-z={spring.z} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh castShadow>
        <cylinderGeometry args={[0.34, 0.34, 0.08, 32]} />
        <meshStandardMaterial color={color} metalness={0.35} roughness={0.35} emissive={color} emissiveIntensity={0.18} />
      </mesh>
      <mesh>
        <cylinderGeometry args={[0.22, 0.22, 0.09, 24]} />
        <meshStandardMaterial color="#fff7fb" metalness={0.2} roughness={0.4} />
      </mesh>
      <mesh>
        <torusGeometry args={[0.28, 0.025, 8, 24]} />
        <meshStandardMaterial color="#f5c451" metalness={0.6} roughness={0.3} emissive="#f5c451" emissiveIntensity={0.25} />
      </mesh>
    </animated.group>
  );
}
