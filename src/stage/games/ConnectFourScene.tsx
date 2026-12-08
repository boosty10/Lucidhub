import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useSpring, animated } from "@react-spring/three";
import { CuboidCollider, CylinderCollider, RigidBody } from "@react-three/rapier";
import { GameStage } from "../GameStage.tsx";
import { PhysicsStage, usePhysicsLive } from "../PhysicsStage.tsx";
import { useRoom } from "../net/useRoom.ts";
import { stageProfile } from "../perf.ts";
import { Chip } from "../primitives/Chip.tsx";
import { PlayingCard } from "../primitives/PlayingCard.tsx";
import { ConnectBoard, DiscMesh, discColor, slotPosition } from "../primitives/BoardDisc.tsx";

const profile = stageProfile();

function TweenDisc({ col, row, player }: { col: number; row: number; player: number }) {
  const [x, y, z] = slotPosition(col, row);
  const spring = useSpring({ from: { y: 8 }, to: { y }, config: { tension: 120, friction: 14 } });
  return (
    <animated.group position-x={x} position-y={spring.y} position-z={z}>
      <DiscMesh player={player} />
    </animated.group>
  );
}

function Chutes() {
  const walls = [];
  for (let col = 0; col < 7; col++) {
    const [x] = slotPosition(col, 0);
    walls.push(
      <RigidBody key={`l${col}`} type="fixed" position={[x - 0.46, 4.2, 0.12]} colliders={false}>
        <CuboidCollider args={[0.05, 4.6, 0.45]} />
      </RigidBody>,
      <RigidBody key={`r${col}`} type="fixed" position={[x + 0.46, 4.2, 0.12]} colliders={false}>
        <CuboidCollider args={[0.05, 4.6, 0.45]} />
      </RigidBody>,
    );
  }
  return <group>{walls}</group>;
}

function PhysicsDisc({ col, row, player }: { col: number; row: number; player: number }) {
  const [x, y, z] = slotPosition(col, row);
  return (
    <group>
      <RigidBody type="fixed" position={[x, y - 0.2, z]} colliders={false}>
        <CuboidCollider args={[0.42, 0.08, 0.42]} />
      </RigidBody>
      <RigidBody position={[x, 8, z]} colliders={false} restitution={0.06} friction={0.9} linearDamping={0.4} lockRotations ccd>
        <CylinderCollider args={[0.09, 0.36]} rotation={[Math.PI / 2, 0, 0]} />
        <DiscMesh player={player} />
      </RigidBody>
    </group>
  );
}

function Table({
  cells,
  fresh,
  onColumn,
}: {
  cells: number[];
  fresh: string;
  onColumn: (col: number) => void;
}) {
  const simulate = usePhysicsLive();
  const discs = [];
  for (let i = 0; i < cells.length; i++) {
    const player = cells[i] ?? 0;
    if (!player) continue;
    const row = Math.floor(i / 7);
    const col = i % 7;
    const key = `${col}:${row}`;
    if (key === fresh) {
      discs.push(simulate
        ? <PhysicsDisc key={key} col={col} row={row} player={player} />
        : <TweenDisc key={key} col={col} row={row} player={player} />);
    } else {
      const [x, y, z] = slotPosition(col, row);
      discs.push(
        <group key={key} position={[x, y, z]}>
          <DiscMesh player={player} />
        </group>,
      );
    }
  }
  return (
    <group>
      <ConnectBoard />
      {simulate ? <Chutes /> : null}
      {discs}
      <Chip color="#ff2d8d" position={[-4.3, 0.2, 1.3]} />
      <Chip color="#f5c451" position={[4.3, 0.2, 1.3]} />
      <PlayingCard rank="A" suit="♥" faceUp={false} position={[-4.6, 1.15, -0.4]} />
      <PlayingCard rank="K" suit="♠" faceUp={false} position={[4.6, 1.15, -0.4]} />
      {Array.from({ length: 7 }, (_, col) => {
        const [x] = slotPosition(col, 0);
        return (
          <mesh
            key={`hit${col}`}
            position={[x, 4.2, 0.7]}
            onPointerUp={(event) => {
              event.stopPropagation();
              onColumn(col);
            }}
          >
            <boxGeometry args={[0.9, 7.2, 0.5]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
        );
      })}
    </group>
  );
}

export default function ConnectFourScene() {
  const code = new URLSearchParams(location.search).get("code")?.trim().toUpperCase() ?? "";
  const { snap, status, error, send } = useRoom("connect_four", code);
  const [me, setMe] = useState("");
  const [fresh, setFresh] = useState("");
  const [fx, setFx] = useState(profile);
  const seen = useRef<number[] | null>(null);

  useEffect(() => {
    void fetch("/api/play/connect-four/me", { credentials: "same-origin" })
      .then((res) => res.json())
      .then((body: { id?: string }) => setMe(body.id ?? ""))
      .catch(() => setMe(""));
  }, []);

  useEffect(() => {
    if (!snap) return;
    const before = seen.current;
    seen.current = snap.cells.slice();
    if (!before || snap.moveCount === 0) {
      setFresh("");
      return;
    }
    for (let i = 0; i < snap.cells.length; i++) {
      if ((before[i] ?? 0) === 0 && (snap.cells[i] ?? 0) !== 0) {
        setFresh(`${i % 7}:${Math.floor(i / 7)}`);
        return;
      }
    }
  }, [snap]);

  const role = !snap || !me ? "" : me === snap.seat1 ? "seat1" : me === snap.seat2 ? "seat2" : "spectator";
  const mine = role === "seat1" ? 1 : role === "seat2" ? 2 : 0;
  const myTurn = snap?.phase === "playing" && mine === snap.turn;
  const title = snap?.phase === "won"
    ? `${snap.winnerSeat === 1 ? snap.name1 : snap.name2} connects four`
    : snap?.phase === "draw"
      ? "Draw"
      : myTurn
        ? "Your drop"
        : role === "spectator"
          ? "Watching"
          : "Waiting";

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden", background: "#07010c" }}>
      <GameStage profile={fx}>
        <PhysicsStage enabled={!fx.reduced}>
          <Table
            cells={snap?.cells ?? Array.from({ length: 42 }, () => 0)}
            fresh={fresh}
            onColumn={(col) => {
              if (myTurn) send("drop", { col });
            }}
          />
        </PhysicsStage>
      </GameStage>
      <header style={bar}>
        <a href="/play" style={link}>JFLO</a>
        <strong style={{ fontFamily: "Oswald, sans-serif", letterSpacing: "0.04em" }}>{code || "Connect Four"}</strong>
        <span style={{ color: myTurn ? discColor(mine || 1) : "#c9a8be" }}>{status === "error" ? error : title}</span>
        <button type="button" style={ghost} onClick={() => setFx((prev) => ({ ...prev, reduced: !prev.reduced, dpr: prev.reduced ? [1, 1.5] : 1 }))}>
          {fx.reduced ? "Effects off" : "Effects on"}
        </button>
      </header>
      <footer style={foot}>
        <span>{snap ? `${snap.name1 || "Pink"} vs ${snap.name2 || "Gold"}` : "Connecting…"}</span>
        <span>{snap ? `${snap.spectators} watching` : ""}</span>
        {snap && snap.phase !== "playing" && role !== "spectator" ? (
          <button type="button" style={ghost} onClick={() => send("rematch")}>
            {(role === "seat1" ? snap.rematch1 : snap.rematch2) ? "Waiting for the other player" : "Rematch"}
          </button>
        ) : null}
        {snap?.runId ? <a href={`/play/connect-four/leaderboard`} style={link}>Leaderboard</a> : null}
      </footer>
    </div>
  );
}

const bar: CSSProperties = {
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  display: "flex",
  gap: 16,
  alignItems: "center",
  justifyContent: "space-between",
  padding: "12px 16px",
  color: "#fff7fb",
  background: "linear-gradient(#07010cf2, #07010c00)",
  fontFamily: "Nunito, sans-serif",
  pointerEvents: "none",
};
const foot: CSSProperties = {
  ...bar,
  top: "auto",
  bottom: 0,
  background: "linear-gradient(#07010c00, #07010cf2)",
};
const link: CSSProperties = { color: "#ffd0ea", pointerEvents: "auto", textDecoration: "none", fontWeight: 800 };
const ghost: CSSProperties = {
  pointerEvents: "auto",
  background: "transparent",
  color: "#fff7fb",
  border: "1px solid rgba(255,45,141,0.45)",
  borderRadius: 999,
  padding: "6px 12px",
  cursor: "pointer",
};
