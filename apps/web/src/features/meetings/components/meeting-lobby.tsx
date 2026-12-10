"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  ArrowLeft,
  Camera,
  CameraOff,
  Mic,
  MicOff,
  MonitorUp,
  Speaker,
  Video,
} from "lucide-react";

import type { JitsiSession } from "../api/jitsi-gateway";
import type { Meeting } from "../api/meetings-gateway";
import type { JoinOptions } from "./jitsi-meeting-room";
import styles from "./meeting-call.module.css";
import {
  avatarTone,
  formatTime,
  initials,
  personName,
} from "./meetings-format";

type DeviceKind = "audioinput" | "audiooutput" | "videoinput";

interface DeviceChoice {
  deviceId: string;
  label: string;
}

const DEVICE_LABELS: Record<DeviceKind, string> = {
  audioinput: "Microphone",
  audiooutput: "Speaker",
  videoinput: "Camera",
};

function mediaDevices(): MediaDevices | null {
  return typeof navigator !== "undefined" && navigator.mediaDevices
    ? navigator.mediaDevices
    : null;
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

function dayLabel(value: string) {
  const start = new Date(value);
  const today = new Date();
  const days = Math.round(
    (new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate(),
    ).getTime() -
      new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate(),
      ).getTime()) /
      86_400_000,
  );
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(start);
}

/**
 * Pre-join check: preview the camera and microphone, pick devices, then join.
 * Everything here stays in the browser; the choice is handed to the Jitsi
 * room, which starts with the same mic/camera state and devices.
 */
export function MeetingLobby({
  meeting,
  userId,
  session,
  onBack,
  onJoin,
}: {
  meeting: Meeting;
  userId: string;
  session: UseQueryResult<JitsiSession>;
  onBack: () => void;
  onJoin: (options: JoinOptions) => void;
}) {
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [devices, setDevices] = useState<Record<DeviceKind, DeviceChoice[]>>({
    audioinput: [],
    audiooutput: [],
    videoinput: [],
  });
  const [selected, setSelected] = useState<Record<DeviceKind, string>>({
    audioinput: "",
    audiooutput: "",
    videoinput: "",
  });
  const [cameraProblem, setCameraProblem] = useState<string | null>(null);
  const [micProblem, setMicProblem] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const levelRef = useRef<HTMLSpanElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const supported = mediaDevices() !== null;

  const me =
    meeting.organizer.id === userId
      ? meeting.organizer
      : (meeting.participants.find((person) => person.id === userId) ?? null);
  const displayName = me
    ? personName(me)
    : (session.data?.displayName ?? "You");
  const accepted = meeting.participants.filter(
    (person) => person.response === "ACCEPTED",
  );

  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);
  // The lobby covers the page: focus starts on "Back", Escape goes back.
  useEffect(() => {
    backRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") onBackRef.current();
    }
    document.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  // Device lists carry labels only once the page has media permission, so
  // they are re-read after each successful preview.
  const refreshDevices = useCallback(async () => {
    const media = mediaDevices();
    if (!media?.enumerateDevices) return;
    try {
      const list = await media.enumerateDevices();
      const next: Record<DeviceKind, DeviceChoice[]> = {
        audioinput: [],
        audiooutput: [],
        videoinput: [],
      };
      for (const device of list) {
        if (!(device.kind in next) || !device.deviceId) continue;
        const kind = device.kind as DeviceKind;
        next[kind].push({
          deviceId: device.deviceId,
          label:
            device.label || `${DEVICE_LABELS[kind]} ${next[kind].length + 1}`,
        });
      }
      setDevices(next);
      setSelected((current) => {
        const result = { ...current };
        for (const kind of Object.keys(next) as DeviceKind[]) {
          if (!next[kind].some((device) => device.deviceId === current[kind]))
            result[kind] = next[kind][0]?.deviceId ?? "";
        }
        return result;
      });
    } catch {
      // Without a device list the defaults are used.
    }
  }, []);

  // Camera preview.
  useEffect(() => {
    const media = mediaDevices();
    const video = videoRef.current;
    if (!cameraOn || !media?.getUserMedia) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    media
      .getUserMedia({
        video: selected.videoinput
          ? { deviceId: { exact: selected.videoinput } }
          : true,
      })
      .then((result) => {
        if (cancelled) {
          stopStream(result);
          return;
        }
        stream = result;
        setCameraProblem(null);
        if (video) video.srcObject = result;
        void refreshDevices();
      })
      .catch(() => {
        if (!cancelled)
          setCameraProblem(
            "We can't use your camera. Check the browser's permission.",
          );
      });
    return () => {
      cancelled = true;
      stopStream(stream);
      if (video) video.srcObject = null;
    };
  }, [cameraOn, selected.videoinput, refreshDevices]);

  // Microphone level meter.
  useEffect(() => {
    const media = mediaDevices();
    const meter = levelRef.current;
    if (!micOn || !media?.getUserMedia) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let frame = 0;
    media
      .getUserMedia({
        audio: selected.audioinput
          ? { deviceId: { exact: selected.audioinput } }
          : true,
      })
      .then((result) => {
        if (cancelled) {
          stopStream(result);
          return;
        }
        stream = result;
        setMicProblem(null);
        void refreshDevices();
        const AudioContextClass =
          typeof window !== "undefined" ? window.AudioContext : undefined;
        if (!AudioContextClass) return;
        context = new AudioContextClass();
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaStreamSource(result).connect(analyser);
        const samples = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(samples);
          let sum = 0;
          for (const sample of samples) sum += sample;
          const level = Math.min(1, sum / samples.length / 90);
          if (meter) meter.style.width = `${Math.round(level * 100)}%`;
          frame = window.requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => {
        if (!cancelled)
          setMicProblem(
            "We can't use your microphone. Check the browser's permission.",
          );
      });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      void context?.close();
      stopStream(stream);
      if (meter) meter.style.width = "0%";
    };
  }, [micOn, selected.audioinput, refreshDevices]);

  function labelOf(kind: DeviceKind) {
    return (
      devices[kind].find((device) => device.deviceId === selected[kind])
        ?.label ?? undefined
    );
  }

  function join(present: boolean) {
    const chosen: JoinOptions["devices"] = {};
    const audioInput = labelOf("audioinput");
    const audioOutput = labelOf("audiooutput");
    const videoInput = labelOf("videoinput");
    if (audioInput) chosen.audioInput = audioInput;
    if (audioOutput) chosen.audioOutput = audioOutput;
    if (videoInput) chosen.videoInput = videoInput;
    onJoin({
      audioMuted: !micOn,
      videoMuted: !cameraOn,
      present,
      devices: chosen,
    });
  }

  const cameraLive = cameraOn && supported && cameraProblem === null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="meeting-lobby-title"
      className={styles.lobby}
      data-meeting-lobby
    >
      <header className={styles.lobbyBar}>
        <button
          ref={backRef}
          type="button"
          className={styles.backButton}
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
          Back to meetings
        </button>
        <span className={styles.lobbyBrand} aria-hidden="true">
          <span className={styles.roomLogo}>
            <Video />
          </span>
          <span className={styles.serif}>lela</span> Meet
        </span>
        <span className={styles.lobbyUser}>
          {me ? (
            <span
              className={styles.callAvatar}
              data-tone={avatarTone(me.id)}
              aria-hidden="true"
            >
              {initials(me)}
            </span>
          ) : null}
          <span className={styles.lobbyUserText}>
            <strong>{displayName}</strong>
            {me ? <span>{me.email}</span> : null}
          </span>
        </span>
      </header>

      <div className={styles.lobbyBody}>
        <section className={styles.previewColumn} aria-label="Preview">
          <div className={styles.preview}>
            {/* Muted: the preview must never play your own voice back. */}
            <video
              ref={videoRef}
              className={styles.previewVideo}
              hidden={!cameraLive}
              autoPlay
              playsInline
              muted
            />
            {!cameraLive ? (
              <div className={styles.previewOff}>
                <span
                  className={styles.previewAvatar}
                  data-tone={me ? avatarTone(me.id) : "0"}
                  aria-hidden="true"
                >
                  {me ? initials(me) : "?"}
                </span>
                <p>
                  {!supported
                    ? "This browser can't preview your camera."
                    : (cameraProblem ??
                      (cameraOn
                        ? "Starting your camera…"
                        : "Your camera is off"))}
                </p>
              </div>
            ) : null}
            <span className={styles.previewName}>{displayName}</span>
            <div className={styles.previewControls}>
              <button
                type="button"
                className={styles.toggle}
                data-off={!micOn}
                aria-pressed={micOn}
                aria-label="Microphone"
                onClick={() => setMicOn((value) => !value)}
              >
                {micOn ? (
                  <Mic aria-hidden="true" />
                ) : (
                  <MicOff aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                className={styles.toggle}
                data-off={!cameraOn}
                aria-pressed={cameraOn}
                aria-label="Camera"
                onClick={() => setCameraOn((value) => !value)}
              >
                {cameraOn ? (
                  <Camera aria-hidden="true" />
                ) : (
                  <CameraOff aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
          <div className={styles.meter} aria-hidden="true">
            <Mic />
            <span className={styles.meterTrack}>
              <span ref={levelRef} className={styles.meterFill} />
            </span>
          </div>
          {micProblem ? (
            <p className={styles.lobbyWarning}>{micProblem}</p>
          ) : null}
          <div className={styles.deviceGrid}>
            {(["audioinput", "audiooutput", "videoinput"] as const).map(
              (kind) => (
                <label key={kind} className={styles.deviceField}>
                  <span>
                    {kind === "audioinput" ? (
                      <Mic aria-hidden="true" />
                    ) : kind === "audiooutput" ? (
                      <Speaker aria-hidden="true" />
                    ) : (
                      <Camera aria-hidden="true" />
                    )}
                    {DEVICE_LABELS[kind]}
                  </span>
                  <select
                    value={selected[kind]}
                    disabled={devices[kind].length === 0}
                    onChange={(event) =>
                      setSelected((current) => ({
                        ...current,
                        [kind]: event.target.value,
                      }))
                    }
                  >
                    {devices[kind].length === 0 ? (
                      <option value="">System default</option>
                    ) : null}
                    {devices[kind].map((device) => (
                      <option key={device.deviceId} value={device.deviceId}>
                        {device.label}
                      </option>
                    ))}
                  </select>
                </label>
              ),
            )}
          </div>
        </section>

        <section className={styles.joinColumn}>
          <p className={styles.eyebrow}>Ready to join?</p>
          <h2 id="meeting-lobby-title" className={styles.serif}>
            {meeting.title}
          </h2>
          <p className={styles.joinMeta}>
            {dayLabel(meeting.startAt)}, {formatTime(meeting.startAt)} –{" "}
            {formatTime(meeting.endAt)} · Hosted by{" "}
            {meeting.organizer.id === userId
              ? "you"
              : personName(meeting.organizer)}
          </p>

          <div className={styles.inviteCard}>
            <span className={styles.callAvatars} aria-hidden="true">
              {(accepted.length > 0 ? accepted : meeting.participants)
                .slice(0, 4)
                .map((person) => (
                  <span
                    key={person.id}
                    className={styles.callAvatar}
                    data-tone={avatarTone(person.id)}
                  >
                    {initials(person)}
                  </span>
                ))}
            </span>
            <span>
              <strong>
                {accepted.length} of {meeting.participants.length} accepted
              </strong>
              <span className={styles.inviteHint}>
                {meeting.participants.length === 0
                  ? "No one else is invited"
                  : `${meeting.participants.length} invited`}
              </span>
            </span>
          </div>

          {session.isError ? (
            <p role="alert" className={styles.lobbyError}>
              {session.error instanceof Error
                ? session.error.message
                : "Could not join the meeting. Try again."}
            </p>
          ) : null}
          {session.isPending ? (
            <p role="status" className={styles.inviteHint}>
              Preparing the meeting room…
            </p>
          ) : null}

          <div className={styles.joinButtons}>
            <button
              type="button"
              className={styles.joinNow}
              disabled={!session.isSuccess}
              onClick={() => join(false)}
            >
              <Video aria-hidden="true" />
              Join now
            </button>
            <button
              type="button"
              className={styles.joinPresent}
              disabled={!session.isSuccess}
              onClick={() => join(true)}
            >
              <MonitorUp aria-hidden="true" />
              Join and present
            </button>
          </div>

          <ul className={styles.chips} aria-label="Join settings">
            <li data-off={!micOn}>
              {micOn ? (
                <Mic aria-hidden="true" />
              ) : (
                <MicOff aria-hidden="true" />
              )}
              {micOn ? "Mic on" : "Mic off"}
            </li>
            <li data-off={!cameraOn}>
              {cameraOn ? (
                <Camera aria-hidden="true" />
              ) : (
                <CameraOff aria-hidden="true" />
              )}
              {cameraOn ? "Camera on" : "Camera off"}
            </li>
            {session.data ? (
              <li>
                <Video aria-hidden="true" />
                {session.data.roomName}
              </li>
            ) : null}
          </ul>
        </section>
      </div>
    </div>
  );
}
