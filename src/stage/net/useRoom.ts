import { useEffect, useRef, useState } from "react";
import { hubClient, readSnap, type TableRoom, type TableSnap } from "./client.ts";

export type RoomStatus = "connecting" | "joined" | "error";

/**
 * Join a hub Colyseus room with the Discord cookie already on this origin.
 * A dropped socket tries the reconnection token once. Leaving the page is a consented leave.
 */
export function useRoom(roomName: string, code: string) {
  const [snap, setSnap] = useState<TableSnap | null>(null);
  const [status, setStatus] = useState<RoomStatus>(code ? "connecting" : "error");
  const [error, setError] = useState(code ? "" : "Missing room code.");
  const roomRef = useRef<TableRoom | null>(null);

  useEffect(() => {
    if (!code) return;
    let gone = false;
    let current: TableRoom | null = null;
    const client = hubClient();
    const key = `jflo-room:${roomName}:${code}`;

    const bind = (room: TableRoom) => {
      current = room;
      roomRef.current = room;
      sessionStorage.setItem(key, room.reconnectionToken);
      const pull = () => {
        if (!gone) setSnap(readSnap(room.state));
      };
      room.onStateChange(pull);
      pull();
      setStatus("joined");
      setError("");
      room.onLeave((leaveCode) => {
        if (gone || leaveCode === 4000 || current !== room) return;
        const token = room.reconnectionToken;
        if (!token) {
          setStatus("error");
          setError("Disconnected.");
          return;
        }
        client.reconnect(token).then((next) => {
          if (gone) {
            void next.leave(true);
            return;
          }
          bind(next);
        }).catch(() => {
          if (!gone) {
            setStatus("error");
            setError("Disconnected.");
          }
        });
      });
    };

    const saved = sessionStorage.getItem(key);
    const join = saved
      ? client.reconnect(saved).catch(() => client.joinOrCreate(roomName, { code }))
      : client.joinOrCreate(roomName, { code });
    join.then((room) => {
      if (gone) {
        void room.leave(true);
        return;
      }
      bind(room);
    }).catch((err: unknown) => {
      if (gone) return;
      sessionStorage.removeItem(key);
      setStatus("error");
      setError(err instanceof Error ? err.message : "Could not join the table.");
    });

    return () => {
      gone = true;
      void current?.leave(true);
      roomRef.current = null;
    };
  }, [roomName, code]);

  return {
    snap,
    status,
    error,
    send(type: string, message?: unknown) {
      roomRef.current?.send(type, message);
    },
  };
}
