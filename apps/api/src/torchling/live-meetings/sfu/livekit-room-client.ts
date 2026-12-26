import type { LiveMeetingFrame } from "@rakazo/contracts/live-meetings";
import {
  LIVE_MEETING_MAX_PEOPLE_PER_ROOM,
  LiveMeetingFrameSchema,
} from "@rakazo/contracts/live-meetings";
import { deadlineSignal } from "@rakazo/core";
import { z } from "zod";
import type { LiveKitCredentials } from "./livekit-jwt.js";
import { issueRoomGrant } from "./livekit-jwt.js";

export interface RoomService {
  createRoom(name: string): Promise<string>;
  deleteRoom(room: string): Promise<void>;
  removeParticipant(room: string, identity: string): Promise<void>;
  mutePublishedTrack(
    room: string,
    identity: string,
    trackSid: string,
    muted: boolean,
  ): Promise<void>;
  sendData(room: string, frame: LiveMeetingFrame, destinations: string[]): Promise<void>;
}
export function secureEndpoint(url: string) {
  const base = new URL(url);
  if (base.username || base.password || base.search || base.hash || base.pathname !== "/")
    throw new Error("Invalid media origin");
  if (
    base.protocol !== "https:" &&
    !(base.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(base.hostname))
  )
    throw new Error("HTTPS required");
  return base;
}
export function recipients(frame: LiveMeetingFrame, targets: string[]) {
  const privateFrame =
    frame.type === "meeting.revoked" ||
    frame.type === "bot.private_preview" ||
    (frame.type === "bot.tool_progress" && !!frame.recipientUserId);
  if (
    !targets.length ||
    targets.some((x) => !x.startsWith("human:")) ||
    (privateFrame && targets.length !== 1)
  )
    throw new Error("Invalid room recipients");
  return [...new Set(targets)];
}
export function createLiveKitRoomClient(
  url: string,
  credentials: LiveKitCredentials,
  request = fetch,
): RoomService {
  const base = secureEndpoint(url.replace(/^ws/, "http"));
  async function call(method: string, room: string, body: object, admin = true) {
    const response = await request(new URL(`/twirp/livekit.RoomService/${method}`, base), {
      method: "POST",
      redirect: "error",
      signal: deadlineSignal(method === "RemoveParticipant" ? 1500 : 5000),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${issueRoomGrant(credentials, room, admin)}`,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      if (response.status === 404 && (method === "DeleteRoom" || method === "RemoveParticipant"))
        return;
      throw new Error(`RoomService ${method} failed (${response.status})`);
    }
    return response.json();
  }
  return {
    async createRoom(name) {
      const result = await call(
        "CreateRoom",
        name,
        { name, maxParticipants: LIVE_MEETING_MAX_PEOPLE_PER_ROOM + 1, emptyTimeout: 300 },
        false,
      );
      return z.object({ sid: z.string().min(1), name: z.literal(name) }).parse(result).sid;
    },
    async deleteRoom(room) {
      await call("DeleteRoom", room, { room }, false);
    },
    async removeParticipant(room, identity) {
      await call("RemoveParticipant", room, { room, identity });
    },
    async mutePublishedTrack(room, identity, trackSid, muted) {
      await call("MutePublishedTrack", room, { room, identity, trackSid, muted });
    },
    async sendData(room, frame, destinations) {
      const data = Buffer.from(JSON.stringify(LiveMeetingFrameSchema.parse(frame))).toString(
        "base64",
      );
      await call("SendData", room, {
        room,
        data,
        kind: 0,
        destinationIdentities: recipients(frame, destinations),
      });
    },
  };
}
