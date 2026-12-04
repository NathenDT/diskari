import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import { File as RecordingFile } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { apiOrigin } from "./context";
import { supabase } from "./supabase";
import { mobileTradingProfile } from "./trading-profile";

const recordingLimitMs = 60_000;
const waveBars = 36;
const recordingOptions = { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true };

export function quietWave() {
  return Array.from({ length: waveBars }, () => 0.08);
}

function waveLevel(metering: number | undefined) {
  if (metering == null || Number.isNaN(metering)) return 0.08;
  const clamped = Math.min(0, Math.max(-50, metering));
  return (clamped + 50) / 50;
}

export function appendTranscript(current: string, transcript: string) {
  const spoken = transcript.trim().replace(/\s+/g, " ");
  if (!spoken) return current;
  const joined = current.trim() ? `${current.trimEnd()} ${spoken}` : spoken;
  return joined.slice(0, 2000);
}

export function useVoiceInput(onText: (text: string) => void, paused: boolean) {
  const supported = Boolean(apiOrigin);
  const [phase, setPhase] = useState<"idle" | "requesting" | "listening" | "transcribing">("idle");
  const [levels, setLevels] = useState(quietWave);
  const [error, setError] = useState("");
  const onTextRef = useRef(onText);
  const pausedRef = useRef(paused);
  const phaseRef = useRef(phase);
  const session = useRef(0);
  const discard = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  onTextRef.current = onText;
  pausedRef.current = paused;
  phaseRef.current = phase;

  const recorder = useAudioRecorder(recordingOptions, (status) => {
    if (status.hasError && phaseRef.current === "listening") {
      setPhase("idle");
      setError("Diskari could not use the microphone.");
      return;
    }
    if (status.isFinished && phaseRef.current === "listening" && !discard.current) {
      void transcribe(session.current, status.url ?? recorder.uri);
    }
  });

  useEffect(() => {
    if (phase !== "listening" || typeof recorder.getStatus !== "function") return;
    const timer = setInterval(() => {
      try {
        const level = waveLevel(recorder.getStatus().metering);
        setLevels((current) => current.slice(1).concat(level));
      } catch {
        setLevels((current) => current.slice(1).concat(0.08));
      }
    }, 70);
    return () => clearInterval(timer);
  }, [phase, recorder]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discard.current = true;
      session.current += 1;
      controller.current?.abort();
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!paused || phaseRef.current === "idle") return;
    discard.current = true;
    session.current += 1;
    controller.current?.abort();
    if (timer.current) clearTimeout(timer.current);
    if (phaseRef.current === "listening") void recorder.stop();
    phaseRef.current = "idle";
    setPhase("idle");
  }, [paused, recorder]);

  async function transcribe(id: number, uri: string | null) {
    if (id !== session.current || discard.current) return;
    session.current += 1;
    if (timer.current) clearTimeout(timer.current);
    if (!mounted.current) return;
    if (!uri) {
      setPhase("idle");
      setError("No speech was detected.");
      return;
    }
    phaseRef.current = "transcribing";
    setPhase("transcribing");
    const active = new AbortController();
    controller.current = active;
    try {
      const token = (await supabase?.auth.getSession())?.data.session?.access_token;
      if (active.signal.aborted || !mounted.current) return;
      const body = new FormData();
      body.append("audio", await recordingFile(uri));
      const beta = mobileTradingProfile() === "beta";
      const response = await fetch(`${apiOrigin}/api/strategy-transcriptions`, {
        method: "POST",
        body,
        signal: active.signal,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(beta ? { "X-Diskari-Trading-Profile": "beta" } : {}),
        },
      });
      const payload = await response.json() as { text?: string; error?: string };
      if (active.signal.aborted || !mounted.current) return;
      const text = payload.text?.trim();
      if (!response.ok || !text) throw new Error(payload.error || "No speech was detected.");
      onTextRef.current(text);
      setError("");
    } catch (cause) {
      if (active.signal.aborted || !mounted.current) return;
      setError(cause instanceof TypeError
        ? "Diskari could not reach the AI server. Check the API connection."
        : cause instanceof Error && cause.message ? cause.message
        : "Diskari could not transcribe that recording. You can type the strategy instead.");
    } finally {
      if (mounted.current && phaseRef.current === "transcribing") {
        phaseRef.current = "idle";
        setPhase("idle");
      }
    }
  }

  async function finish(id: number) {
    if (id !== session.current) return;
    if (timer.current) clearTimeout(timer.current);
    try {
      await recorder.stop();
    } catch {
      if (mounted.current) setError("Diskari could not use the microphone.");
    }
    await transcribe(id, recorder.uri);
  }

  function cancel() {
    if (phaseRef.current !== "listening") return;
    discard.current = true;
    session.current += 1;
    if (timer.current) clearTimeout(timer.current);
    void recorder.stop();
    phaseRef.current = "idle";
    setPhase("idle");
    setError("");
  }

  async function toggle() {
    if (!supported || phaseRef.current === "transcribing" || phaseRef.current === "requesting" || pausedRef.current) return;
    if (phaseRef.current === "listening") {
      await finish(session.current);
      return;
    }
    phaseRef.current = "requesting";
    setPhase("requesting");
    setLevels(quietWave());
    setError("");
    discard.current = false;
    let permission: { granted: boolean };
    try {
      permission = await requestRecordingPermissionsAsync();
    } catch {
      if (!mounted.current) return;
      phaseRef.current = "idle";
      setPhase("idle");
      setError("Diskari could not use the microphone.");
      return;
    }
    if (!permission.granted) {
      if (!mounted.current) return;
      phaseRef.current = "idle";
      setPhase("idle");
      setError("Allow microphone access to speak a strategy.");
      return;
    }
    if (!mounted.current || pausedRef.current) {
      if (mounted.current) {
        phaseRef.current = "idle";
        setPhase("idle");
      }
      return;
    }
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      const id = session.current + 1;
      session.current = id;
      recorder.record({ forDuration: 60 });
      phaseRef.current = "listening";
      setPhase("listening");
      timer.current = setTimeout(() => { void finish(id); }, recordingLimitMs);
    } catch {
      if (!mounted.current) return;
      phaseRef.current = "idle";
      setPhase("idle");
      setError("Diskari could not use the microphone.");
    }
  }

  return {
    supported,
    requesting: phase === "requesting",
    listening: phase === "listening",
    transcribing: phase === "transcribing",
    levels,
    error,
    toggle,
    cancel,
  };
}

async function recordingFile(uri: string) {
  if (Platform.OS === "web") {
    const blob = await (await fetch(uri)).blob();
    const type = (blob.type || "audio/webm").split(";", 1)[0];
    const extension = type.includes("mp4") || type.includes("m4a") ? "m4a" : "webm";
    return new File([blob], `strategy.${extension}`, { type });
  }
  // React Native cannot build a Blob from the file bytes. Expo's fetch reads a part that exposes bytes().
  const file = new RecordingFile(uri);
  return { name: "strategy.m4a", type: "audio/mp4", bytes: () => file.bytes() } as unknown as Blob;
}
