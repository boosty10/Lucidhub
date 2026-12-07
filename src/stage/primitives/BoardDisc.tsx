export const PITCH = 1.02;

export function slotPosition(col: number, row: number): [number, number, number] {
  return [(col - 3) * PITCH, 0.5 + row * PITCH, 0.12];
}

export function discColor(player: number) {
  return player === 2 ? "#f5c451" : "#ff2d8d";
}

export function DiscMesh({ player }: { player: number }) {
  const color = discColor(player);
  return (
    <mesh castShadow rotation={[Math.PI / 2, 0, 0]}>
      <cylinderGeometry args={[0.38, 0.38, 0.18, 28]} />
      <meshStandardMaterial color={color} metalness={0.45} roughness={0.28} emissive={color} emissiveIntensity={0.22} />
    </mesh>
  );
}

/** A Connect Four frame made of boxes and rings. The holes are empty space, not a downloaded model. */
export function ConnectBoard() {
  const posts = [];
  for (let col = 0; col <= 7; col++) {
    posts.push(
      <mesh key={`p${col}`} position={[(col - 3.5) * PITCH, 3.05, 0]} castShadow>
        <boxGeometry args={[0.12, 6.3, 0.42]} />
        <meshStandardMaterial color="#2a0a18" metalness={0.25} roughness={0.45} />
      </mesh>,
    );
  }
  const rails = [];
  for (let row = 0; row <= 6; row++) {
    rails.push(
      <mesh key={`r${row}`} position={[0, row * PITCH, 0]}>
        <boxGeometry args={[7.3, 0.1, 0.42]} />
        <meshStandardMaterial color="#3a1024" metalness={0.2} roughness={0.5} />
      </mesh>,
    );
  }
  return (
    <group>
      <mesh position={[0, 3.05, -0.28]} receiveShadow>
        <boxGeometry args={[7.5, 6.5, 0.18]} />
        <meshStandardMaterial color="#12040c" roughness={0.7} metalness={0.1} />
      </mesh>
      {posts}
      {rails}
      <mesh position={[0, -0.15, 0]} receiveShadow>
        <boxGeometry args={[8.2, 0.28, 1.4]} />
        <meshStandardMaterial color="#1a0812" metalness={0.3} roughness={0.4} />
      </mesh>
    </group>
  );
}
