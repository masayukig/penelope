import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { useCallback, useEffect, useState } from "react";

import { FRAMINGS, type Framing, type PoseSketch, type PoseTrial } from "@penelope/contract";

import { type Api, Refused } from "../model/api.ts";
import { faceWord } from "./words.ts";

type Run =
  | { kind: "starting"; outdated?: true }
  | { kind: "result"; trial: PoseTrial }
  | { kind: "notice"; text: string; error: boolean };
export type PoseError = (failure: unknown, fallback: string) => string | undefined;

const changed = { kind: "notice", text: "描画に使う入力が変わったため、前の絵は見本に使いません。", error: false } as const;
const expired = { kind: "notice", text: "試し描きの期限が切れたか、元の入力が変わりました。もう一度描くか、見本なしで足してください。", error: true } as const;
const reasons: Record<string, string> = {
  "no-outfit": "いま着ている服がないため、試し描きできません。",
  "drawer-unavailable": "いまは描けません。しばらくしてからお試しください。",
};

export function usePoseTrial(api: Api, describeError: PoseError, refresh: () => Promise<void>) {
  const [run, setRun] = useState<Run>();
  const expire = useCallback((id: string) => {
    setRun((now) => now?.kind === "result" && now.trial.id === id ? expired : now);
  }, []);

  useEffect(() => {
    if (run?.kind !== "result") return;
    const { id, state } = run.trial;
    if (state === "done") {
      const timer = setTimeout(() => expire(id), 30 * 60 * 1000);
      return () => clearTimeout(timer);
    }
    if (state !== "queued" && state !== "drawing") return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const trial = await api.poseTrial(id);
        if (active) setRun((now) => now === run ? { kind: "result", trial } : now);
      } catch (failure) {
        if (!active) return;
        if (failure instanceof Refused && failure.status === 404) expire(id);
        else {
          const text = describeError(failure, "試し描きの状態を読み込めませんでした。もう一度お試しください。");
          setRun((now) => now !== run ? now : text ? { kind: "notice", text, error: true } : undefined);
        }
      }
    }, 2000);
    return () => { active = false; clearTimeout(timer); };
  }, [api, describeError, expire, run]);

  const start = async (sketch: PoseSketch) => {
    setRun({ kind: "starting" });
    let result: Run | undefined;
    try {
      result = { kind: "result", trial: await api.startPoseTrial(sketch) };
    } catch (failure) {
      const fallback = failure instanceof Refused ? reasons[failure.message] : undefined;
      const text = describeError(failure, fallback ?? "試し描きを頼めませんでした。もう一度お試しください。");
      if (text) result = { kind: "notice", text, error: true };
      if (failure instanceof Refused && failure.message === "no-outfit") void refresh();
    }
    setRun((now) => now?.kind === "starting" ? now.outdated ? changed : result : now);
  };

  return {
    run, start, expire,
    waiting: run?.kind === "starting" || (run?.kind === "result" && (run.trial.state === "queued" || run.trial.state === "drawing")),
    clear: () => setRun(undefined),
    invalidate: () => setRun((now) => now?.kind === "starting" ? { ...now, outdated: true } : now?.kind === "result" ? changed : now),
  };
}

const states = {
  queued: "順番待ち",
  drawing: "描いています",
  failed: "描けませんでした。もう一度お試しください。",
  unavailable: "いまは描けません。しばらくしてからお試しください。",
  stale: "元の入力が変わり、同じ絵を描けなくなりました。もう一度お試しください。",
};
const frameNames: Record<Framing, string> = { full: "全身", knee: "膝から上", bust: "バストアップ" };
type Done = Extract<PoseTrial, { state: "done" }>;

export function TrialPreview({ api, run, describeError, onExpire }: {
  api: Api; run: Run | undefined; describeError: PoseError; onExpire: (id: string) => void;
}) {
  if (run?.kind === "starting") return <p role="status">{run.outdated ? changed.text : "試し描きを頼んでいます…"}</p>;
  if (run?.kind === "notice") return run.error ? <div role="alert"><Banner status="error" title={run.text} /></div> : <p role="status">{run.text}</p>;
  if (!run) return null;
  const { trial } = run;
  if (trial.state === "done") return <TrialResult key={trial.id} {...{ api, trial, describeError, onExpire }} />;
  return trial.state === "queued" || trial.state === "drawing" ? <p role="status">{states[trial.state]} · {trial.outfit.name}</p>
    : <div role="alert"><Banner status="error" title={states[trial.state]} /></div>;
}

function TrialResult({ api, trial, describeError, onExpire }: { api: Api; trial: Done; describeError: PoseError; onExpire: (id: string) => void }) {
  const [frame, setFrame] = useState<Framing>("full");
  return (
    <div className="pose-result">
      <TrialImage key={frame} api={api} id={trial.id} frame={frame} describeError={describeError} onExpire={onExpire} />
      {!trial.full_only && (
        <div className="pose-framings" role="group" aria-label="試し描きの構図">
          {FRAMINGS.map((item) => (
            <Button key={item} type="button" label={frameNames[item]} variant={frame === item ? "primary" : "ghost"} aria-pressed={frame === item} onClick={() => setFrame(item)} />
          ))}
        </div>
      )}
      <p className="settings-note" role="status">{trial.seconds}秒で描けました · {trial.outfit.name} · {trial.face === null ? "表情なし" : faceWord(trial.face)}{trial.full_only && " · 全身だけ"}</p>
    </div>
  );
}

function TrialImage({ api, id, frame, describeError, onExpire }: {
  api: Api; id: string; frame: Framing; describeError: PoseError; onExpire: (id: string) => void;
}) {
  const [src, setSrc] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void api.poseTrialImage(id, frame, controller.signal).then((image) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(image);
      setSrc(url);
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      if (failure instanceof Refused && failure.status === 404) onExpire(id);
      else setError(describeError(failure, "試し描きの画像を読み込めませんでした。"));
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, describeError, frame, id, onExpire]);

  return (
    <div className="pose-preview">
      {error ? <Banner status="error" title={error} /> : src ? (
        <img src={src} alt={`試し描き・${frameNames[frame]}`} onError={() => setError("試し描きの画像を表示できませんでした。")} />
      ) : <span role="status">画像を読み込み中…</span>}
    </div>
  );
}
