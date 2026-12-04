"use client";

import { useEffect, useRef, useState } from "react";

const recordingLimitMs = 60_000;
const waveBars = 36;

export function quietWave() {
  return Array.from({ length: waveBars }, () => 0.08);
}

export function appendTranscript(current: string, transcript: string) {
  const spoken = transcript.trim().replace(/\s+/g, " ");
  if (!spoken) return current;
  const joined = current.trim() ? `${current.trimEnd()} ${spoken}` : spoken;
  return joined.slice(0, 2000);
}

function preferredType() {
  const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  return types.find((type) => MediaRecorder.isTypeSupported(type));
}

type Capture = {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  discard: boolean;
  monitor?: { close: () => void };
};

function monitorLevel(stream: MediaStream, onLevel: (level: number) => void) {
  if (typeof AudioContext === "undefined") return;
  try {
    const audio = new AudioContext();
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    void audio.resume();
    const data = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let index = 0; index < data.length; index += 1) {
        const sample = (data[index] - 128) / 128;
        sum += sample * sample;
      }
      onLevel(Math.min(1, Math.sqrt(sum / data.length) * 5.5));
    }, 70);
    return { close: () => { clearInterval(timer); source.disconnect(); void audio.close(); } };
  } catch {
    return undefined;
  }
}

export function useVoiceInput(onText: (text: string) => void, paused: boolean) {
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<"idle" | "requesting" | "listening" | "transcribing">("idle");
  const [levels, setLevels] = useState(quietWave);
  const [error, setError] = useState("");
  const onTextRef = useRef(onText);
  const captureRef = useRef<Capture | null>(null);
  const pausedRef = useRef(paused);
  const phaseRef = useRef(phase);
  const mountedRef = useRef(true);
  onTextRef.current = onText;
  pausedRef.current = paused;
  phaseRef.current = phase;

  useEffect(() => {
    setSupported(typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia);
  }, []);

  function closeMonitor(capture: Capture) {
    const monitor = capture.monitor;
    capture.monitor = undefined;
    monitor?.close();
  }

  function release(capture: Capture, discard: boolean) {
    capture.discard = discard || capture.discard;
    closeMonitor(capture);
    capture.controller.abort();
    clearTimeout(capture.timer);
    capture.stream.getTracks().forEach((track) => track.stop());
    if (capture.recorder.state !== "inactive") capture.recorder.stop();
    if (captureRef.current === capture) captureRef.current = null;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const capture = captureRef.current;
      if (capture) release(capture, true);
    };
  }, []);

  useEffect(() => {
    if (!paused) return;
    const capture = captureRef.current;
    if (!capture) return;
    release(capture, true);
    setPhase("idle");
  }, [paused]);

  function cancel() {
    const capture = captureRef.current;
    if (!capture) return;
    release(capture, true);
    phaseRef.current = "idle";
    setPhase("idle");
    setError("");
  }

  async function upload(capture: Capture) {
    closeMonitor(capture);
    clearTimeout(capture.timer);
    capture.stream.getTracks().forEach((track) => track.stop());
    if (capture.discard || !mountedRef.current) return;
    const recordedType = capture.chunks[0]?.type || capture.recorder.mimeType || "audio/webm";
    const type = recordedType.split(";", 1)[0] || "audio/webm";
    if (!capture.chunks.length) {
      if (captureRef.current === capture) captureRef.current = null;
      phaseRef.current = "idle";
      setPhase("idle");
      setError("No speech was detected.");
      return;
    }
    phaseRef.current = "transcribing";
    setPhase("transcribing");
    const extension = type.includes("mp4") || type.includes("m4a") ? "m4a"
      : type.includes("ogg") ? "ogg"
      : type.includes("mpeg") ? "mp3"
      : type.includes("wav") ? "wav"
      : "webm";
    const body = new FormData();
    body.append("audio", new File(capture.chunks, `strategy.${extension}`, { type }));
    try {
      const response = await fetch("/api/strategy-transcriptions", { method: "POST", body, signal: capture.controller.signal });
      const payload = await response.json() as { text?: string; error?: string };
      if (capture.discard || !mountedRef.current) return;
      const text = payload.text?.trim();
      if (!response.ok || !text) throw new Error(payload.error || "No speech was detected.");
      onTextRef.current(text);
      setError("");
    } catch (cause) {
      if (capture.discard || capture.controller.signal.aborted || !mountedRef.current) return;
      setError(cause instanceof TypeError
        ? "Diskari could not reach the AI server. Check the API connection."
        : cause instanceof Error && cause.message ? cause.message
        : "Diskari could not transcribe that recording. You can type the strategy instead.");
    } finally {
      if (captureRef.current === capture) captureRef.current = null;
      if (!capture.discard && mountedRef.current) {
        phaseRef.current = "idle";
        setPhase("idle");
      }
    }
  }

  async function toggle() {
    const current = captureRef.current;
    if (current?.recorder.state === "recording") {
      clearTimeout(current.timer);
      current.recorder.stop();
      return;
    }
    if (phaseRef.current === "transcribing" || phaseRef.current === "requesting" || pausedRef.current) return;
    phaseRef.current = "requesting";
    setPhase("requesting");
    setError("");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause) {
      const name = typeof cause === "object" && cause && "name" in cause ? String(cause.name) : "";
      if (!mountedRef.current) return;
      phaseRef.current = "idle";
      setPhase("idle");
      setError(name === "NotAllowedError" || name === "SecurityError"
        ? "Allow microphone access to speak a strategy."
        : "Diskari could not use the microphone.");
      return;
    }
    if (!mountedRef.current || pausedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      if (mountedRef.current) {
        phaseRef.current = "idle";
        setPhase("idle");
      }
      return;
    }
    let recorder: MediaRecorder;
    try {
      const type = preferredType();
      recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      phaseRef.current = "idle";
      setPhase("idle");
      setError("Diskari could not use the microphone.");
      return;
    }
    const capture: Capture = {
      recorder, stream, chunks: [], controller: new AbortController(), discard: false,
      timer: setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, recordingLimitMs),
    };
    recorder.ondataavailable = (event) => { if (event.data.size > 0) capture.chunks.push(event.data); };
    recorder.onstop = () => { void upload(capture); };
    recorder.onerror = () => {
      capture.discard = true;
      capture.controller.abort();
      clearTimeout(capture.timer);
      stream.getTracks().forEach((track) => track.stop());
      if (captureRef.current === capture) captureRef.current = null;
      if (!mountedRef.current) return;
      phaseRef.current = "idle";
      setPhase("idle");
      setError("Diskari could not use the microphone.");
    };
    capture.monitor = monitorLevel(stream, (level) => {
      if (capture.discard) return;
      setLevels((current) => current.slice(1).concat(level));
    });
    setLevels(quietWave());
    captureRef.current = capture;
    recorder.start(250);
    phaseRef.current = "listening";
    setPhase("listening");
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
