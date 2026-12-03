import type { HouseExpression } from "./house.ts";
import type { OutfitRef } from "./wardrobe.ts";

export type ContextUsage = {
  tokens: number;
  context_window: number;
};

export type SleepStatus = { state: "awake" } | { state: "falling_asleep" | "asleep"; wake_at: string };

export type AgentActivity = "idle" | "thinking" | "tool";

export const MOOD_MAX_LENGTH = 160;

export type AgentStatus = {
  mood: string | null;
  /** The face of the mood (ADR-0093). Null when the mood was set without one. */
  mood_face?: HouseExpression | null;
  /** The outfit worn now (ADR-0092). Null without a wardrobe. */
  outfit?: OutfitRef | null;
  avatar_revision?: string | null;
  sleep: SleepStatus;
  sleepiness: number;
  awake_seconds: number;
  context?: ContextUsage;
};

export type ReceiverStatus = AgentStatus & { activity?: AgentActivity };
