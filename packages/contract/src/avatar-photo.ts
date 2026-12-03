import type { HouseAgentIdentity, HouseConversationRef, HouseExpression, HouseOutingConversationRef } from "./house.ts";

export type AvatarFraming = "full" | "knee" | "bust";
export type AvatarImageShape = "portrait" | "square";
export type AvatarFramings<T> =
  | { full: T; knee?: never; bust?: never }
  | { full: T; knee: T; bust: T };
export type AvatarPoseMood =
  | { mood_free: true; moods?: never }
  | { mood_free?: false; moods?: HouseExpression[] };
export type AvatarPoseDraft = {
  name: string;
  prompt: string;
  full_only: boolean;
  named: boolean;
  shape: AvatarImageShape;
} & AvatarPoseMood;
export type AvatarPoseDefinition = AvatarPoseDraft & { id: string; by: "owner" | "self"; sample?: string };
export type AvatarPoseFile = { poses: AvatarPoseDefinition[] };
export type AvatarOutfitDefinition = { id: string; name: string; prompt: string; sample?: string };
export type AvatarWardrobe = {
  current: { outfit_id: string; changed_at: string | null } | null;
  outfits: AvatarOutfitDefinition[];
};
export type AvatarWardrobeView = AvatarWardrobe & { revision: string };
export type AvatarPoseSettings = { revision: string; poses: (AvatarPoseDefinition & { sample_url?: string })[] };
export type AvatarPoseAdd = { revision: string; pose: AvatarPoseDraft; trial_id?: string };
export type AvatarPoseRemove = { revision: string; pose_id: string };
export type AvatarWardrobeCommand = { agent: "main"; revision: string } & (
  | { kind: "wear"; outfit_id: string }
  | { kind: "add"; name: string; prompt: string; sample_png: string }
  | { kind: "sample"; outfit_id: string; sample_png: string }
);
export type AvatarSandboxPoseCommand = { agent: "main" } & (
  | ({ kind: "add" } & Omit<AvatarPoseAdd, "trial_id">)
  | ({ kind: "remove" } & AvatarPoseRemove)
);

export type AvatarDrawProgress =
  | { state: "queued" | "drawing"; eta_seconds?: number }
  | { state: "failed"; retryable: boolean }
  | { state: "unavailable"; reason: "service" | "capacity" | "no_pose" | "mood" };
export type AvatarImageRef = { url: string; width: number; height: number };
export type AvatarTrialStart = { pose: AvatarPoseDraft; mood_face?: HouseExpression };
export type AvatarTrial = {
  id: string;
  outfit: { id: string; name: string };
  mood_face: HouseExpression | null;
  created_at: string;
} & (AvatarDrawProgress | { state: "ready"; elapsed_seconds: number; framings: AvatarFramings<AvatarImageRef> });

export type AvatarOutfitSummary = {
  id: string;
  name: string;
  changed_at: string | null;
  sample_id?: string;
};
export type HousePhotoOutfit = Omit<AvatarOutfitSummary, "sample_id"> & { sample_url?: string };
export type HouseAvatarPhotoSync = {
  version: 1;
  revision: string;
  outfit: AvatarOutfitSummary | null;
  changes: AvatarOutfitChange[];
};
export type AvatarOutfitChange = { id: string; outfit_name: string; changed_at: string };
export type HouseAvatarPhotoSyncAck = { version: 1; outfit_ack: string[] };
export type HouseAvatarPhotoChanged = { agent_id: string };
export type HouseAvatarPhotoConversation = HouseConversationRef | HouseOutingConversationRef;
export type HouseAvatarPhotoQuery = { conversation: HouseAvatarPhotoConversation };

export type AvatarPhotoSelection = { kind: "auto" } | { kind: "pose"; pose_id: string };
export type AvatarPhotoPicture<T = AvatarImageRef> = {
  id: string;
  pose_name: string;
  used: boolean;
  framings: AvatarFramings<T>;
};
export type AvatarPhotoOffer<T = AvatarImageRef> =
  | { picture: AvatarPhotoPicture<T>; fresh_count: number; progress?: AvatarDrawProgress }
  | { picture: null; fresh_count: 0; progress: AvatarDrawProgress };
export type AvatarNamedPose<T = string> = {
  id: string;
  name: string;
  full_only: boolean;
  sample?: T;
} & (
  | { state: "ready" | "used"; progress?: AvatarDrawProgress }
  | { state: "waiting"; progress: AvatarDrawProgress }
);
export type AvatarPhotoStock<T = AvatarImageRef, S = string> = {
  outfit: AvatarOutfitSummary;
  mood: string | null;
  mood_face: HouseExpression;
  offer: AvatarPhotoOffer<T>;
  named_poses: AvatarNamedPose<S>[];
};
export type HouseCameraResident = { agent: HouseAgentIdentity } & (
  | { state: "asleep" | "disconnected" | "unsupported" | "no_outfit" | "unavailable" }
  | ({ state: "awake"; outfit: HousePhotoOutfit } & Omit<AvatarPhotoStock, "outfit">)
);
export type HouseCameraView = HouseAvatarPhotoQuery & { residents: HouseCameraResident[] };
export type AvatarPictureQuery = { selection: AvatarPhotoSelection; except_picture_id?: string; framing?: AvatarFraming };
export type HouseCameraPictureQuery = HouseAvatarPhotoQuery & AvatarPictureQuery & { agent_id: string };
export type HouseCameraRetry = HouseAvatarPhotoQuery & { agent_id: string; selection: AvatarPhotoSelection };
export type AvatarPictureUse = { picture_id: string; framing: AvatarFraming; selection: AvatarPhotoSelection };
export type HouseCameraPictureUse = AvatarPictureUse & { agent_id: string };
export type HouseCameraDiscard = HouseAvatarPhotoQuery & HouseCameraPictureUse;
export type HouseCameraCapture = HouseAvatarPhotoQuery & { id: string; pictures: HouseCameraPictureUse[] };
export type HouseCameraCaptureAccepted = { id: string; expires_at: string };
export type HouseCameraCaptureResult = { result: "saved" | "not_saved" };

export type AvatarPhotoMedia = { id: string; width: number; height: number };
export type AvatarPhotoBackendView = AvatarPhotoStock<AvatarPhotoMedia, string>;
export type AvatarPhotoBackendOffer = AvatarPhotoOffer<AvatarPhotoMedia>;
export type AvatarPhotoMarkUsed = { capture_id: string; picture_id: string };
export type AvatarDrawClaim = {
  id: string;
  attempt: string;
  prompt: string;
  negative_prompt: string;
  shape: AvatarImageShape;
  full_only: boolean;
  params: Record<string, unknown>;
};
export type AvatarDrawResult =
  | { state: "ready"; framings: AvatarFramings<string> }
  | { state: "rejected" | "unavailable" | "failed" };
