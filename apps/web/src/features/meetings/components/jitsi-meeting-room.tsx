"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, PhoneOff, Video } from "lucide-react";
import type { JitsiSession } from "../api/jitsi-gateway";
import styles from "./meeting-call.module.css";
import { formatTime } from "./meetings-format";

/** The subset of the real `JitsiMeetExternalAPI` surface this component
 * actually uses - kept narrow and local rather than depending on Jitsi's own
 * (unofficial, unpublished) type definitions. */
export interface JitsiMeetApi {
  addEventListener(event: string, listener: (event?: unknown) => void): void;
  executeCommand(command: string): void;
  dispose(): void;
}

/** Device labels as Jitsi's IFrame API expects them (it matches on label). */
export interface JitsiDevices {
  audioInput?: string;
  audioOutput?: string;
  videoInput?: string;
}

export type JitsiExternalApiConstructor = new (
  domain: string,
  options: {
    roomName: string;
    parentNode: HTMLElement;
    jwt?: string;
    userInfo: { displayName: string };
    devices?: JitsiDevices;
    configOverwrite: Record<string, unknown>;
    interfaceConfigOverwrite: Record<string, unknown>;
  },
) => JitsiMeetApi;

/** What the pre-join lobby hands the room: the user's mic/camera choice. */
export interface JoinOptions {
  audioMuted: boolean;
  videoMuted: boolean;
  /** Start sharing the screen as soon as the room is joined. */
  present: boolean;
  devices: JitsiDevices;
}

declare global {
  interface Window {
    JitsiMeetExternalAPI?: JitsiExternalApiConstructor;
  }
}

/** Loads the self-hosted deployment's own IFrame API script exactly once per
 * domain and caches the in-flight/resolved promise at module scope, so
 * repeated mounts (e.g. switching between meetings) never re-fetch it. */
const scriptPromises = new Map<string, Promise<JitsiExternalApiConstructor>>();

function loadExternalApiScript(
  domain: string,
): Promise<JitsiExternalApiConstructor> {
  const cached = scriptPromises.get(domain);
  if (cached) return cached;
  const promise = new Promise<JitsiExternalApiConstructor>(
    (resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://${domain}/external_api.js`;
      script.async = true;
      script.onload = () => {
        if (window.JitsiMeetExternalAPI) resolve(window.JitsiMeetExternalAPI);
        else {
          script.remove();
          reject(new Error("Jitsi external API script did not load"));
        }
      };
      script.onerror = () => {
        script.remove();
        reject(new Error("Could not load the Jitsi meeting script"));
      };
      document.head.append(script);
    },
  );
  scriptPromises.set(domain, promise);
  // Do not keep a rejected load in the module cache; after a transient
  // network or local certificate failure, the user needs to be able to retry.
  void promise.catch(() => {
    if (scriptPromises.get(domain) === promise) scriptPromises.delete(domain);
  });
  return promise;
}

function getLocalJitsiOrigin(domain: string): string | null {
  try {
    const url = new URL(`https://${domain}`);
    if (
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]"
    ) {
      return url.origin;
    }
  } catch {
    // Invalid server domains are handled by the normal connection error.
  }
  return null;
}

function elapsedLabel(milliseconds: number) {
  const total = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

type RoomState = "loading-script" | "connecting" | "ready" | "error";

export function JitsiMeetingRoom({
  session,
  meetingTitle,
  options,
  onLeave,
  canEndForEveryone,
  onEndForEveryone,
  endingForEveryone = false,
  loadExternalApi = loadExternalApiScript,
}: {
  session: JitsiSession;
  meetingTitle: string;
  options?: JoinOptions | undefined;
  onLeave: () => void;
  canEndForEveryone: boolean;
  onEndForEveryone: () => void;
  endingForEveryone?: boolean;
  loadExternalApi?: (domain: string) => Promise<JitsiExternalApiConstructor>;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<JitsiMeetApi | null>(null);
  const [state, setState] = useState<RoomState>("loading-script");
  const [retryCount, setRetryCount] = useState(0);
  const [joinedAt, setJoinedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenUnavailable, setFullscreenUnavailable] = useState(
    () => typeof document !== "undefined" && !document.fullscreenEnabled,
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // The call covers the page; keep the page behind it from scrolling.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // The browser already exits fullscreen on Escape on its own; this just
  // keeps our own control's icon/label in sync with that (and with any
  // other way fullscreen state can change, e.g. the OS taskbar).
  useEffect(() => {
    function handleChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", handleChange);
    return () => document.removeEventListener("fullscreenchange", handleChange);
  }, []);

  async function toggleFullscreen() {
    if (!stageRef.current) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stageRef.current.requestFullscreen();
    } catch {
      // A permissions-policy or user-gesture restriction can still reject
      // the request even when `fullscreenEnabled` reported true upfront -
      // hide the control rather than leave a button that silently does
      // nothing.
      setFullscreenUnavailable(true);
    }
  }

  // Latest callbacks are read through refs rather than listed as effect
  // dependencies - the effect below must only re-run when the room's own
  // identity changes, never on every parent re-render (which would tear
  // down and rebuild the live room on every unrelated state change).
  const onLeaveRef = useRef(onLeave);
  useEffect(() => {
    onLeaveRef.current = onLeave;
  }, [onLeave]);
  const loadExternalApiRef = useRef(loadExternalApi);
  useEffect(() => {
    loadExternalApiRef.current = loadExternalApi;
  }, [loadExternalApi]);
  // The lobby's choice is read once, when the room is built.
  const optionsRef = useRef(options);

  useEffect(() => {
    let cancelled = false;
    let joinTimeout: number | undefined;
    const joinOptions = optionsRef.current;
    loadExternalApiRef
      .current(session.domain)
      .then((Api) => {
        if (cancelled || !containerRef.current) return;
        setState("connecting");
        let joined = false;
        joinTimeout = window.setTimeout(() => {
          if (!cancelled && !joined) setState("error");
        }, 45_000);
        const devices = Object.fromEntries(
          Object.entries(joinOptions?.devices ?? {}).filter(([, label]) =>
            Boolean(label),
          ),
        ) as JitsiDevices;
        const api = new Api(session.domain, {
          roomName: session.roomName,
          parentNode: containerRef.current,
          ...(session.jwt ? { jwt: session.jwt } : {}),
          userInfo: { displayName: session.displayName },
          ...(Object.keys(devices).length > 0 ? { devices } : {}),
          configOverwrite: {
            // Without a lobby choice, join with the camera off as before.
            startWithVideoMuted: joinOptions?.videoMuted ?? true,
            startWithAudioMuted: joinOptions?.audioMuted ?? false,
            // Our own lobby replaces Jitsi's pre-join screen.
            prejoinPageEnabled: false,
          },
          interfaceConfigOverwrite: {
            SHOW_JITSI_WATERMARK: false,
            // "fullscreen" is deliberately omitted - it would fullscreen
            // only Jitsi's own iframe, bypassing our header/leave/end
            // controls. Our own control above fullscreens the whole stage
            // instead, so those stay reachable per the requirement that
            // meeting controls remain accessible in full-screen mode.
            TOOLBAR_BUTTONS: [
              "microphone",
              "camera",
              "desktop",
              "hangup",
              "tileview",
              "chat",
              "raisehand",
            ],
          },
        });
        apiRef.current = api;
        api.addEventListener("videoConferenceJoined", () => {
          joined = true;
          if (joinTimeout !== undefined) window.clearTimeout(joinTimeout);
          if (cancelled) return;
          setState("ready");
          setJoinedAt(Date.now());
          if (joinOptions?.present) api.executeCommand("toggleShareScreen");
        });
        api.addEventListener("errorOccurred", (event) => {
          const error = event as { isFatal?: boolean } | undefined;
          if (!cancelled && !joined && error?.isFatal) {
            if (joinTimeout !== undefined) window.clearTimeout(joinTimeout);
            setState("error");
          }
        });
        api.addEventListener("videoConferenceLeft", () => onLeaveRef.current());
        api.addEventListener("readyToClose", () => onLeaveRef.current());
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
      if (joinTimeout !== undefined) window.clearTimeout(joinTimeout);
      // Always dispose, even if the script/API never finished loading - this
      // is the one line that prevents duplicate instances/memory leaks on
      // every remount (including React Strict Mode's dev double-invoke).
      apiRef.current?.dispose();
      apiRef.current = null;
    };
  }, [
    session.domain,
    session.roomName,
    session.jwt,
    session.displayName,
    retryCount,
  ]);

  function leave() {
    apiRef.current?.executeCommand("hangup");
    onLeave();
  }

  const localOrigin = getLocalJitsiOrigin(session.domain);

  // Covers the page while the call runs; Jitsi's own call UI fills the
  // middle, framed by the meeting's title bar and a leave bar.
  return (
    <div
      ref={stageRef}
      data-jitsi-room
      role="dialog"
      aria-modal="true"
      aria-labelledby="meeting-call-title"
      className={styles.room}
    >
      <header className={styles.roomBar}>
        <span className={styles.roomLogo} aria-hidden="true">
          <Video />
        </span>
        <div className={styles.roomHeading}>
          <h2 id="meeting-call-title">{meetingTitle}</h2>
          <p>
            {joinedAt !== null ? (
              <>
                <span className={styles.liveDot} aria-hidden="true" />
                <span>
                  <span className="sr-only">Time in call </span>
                  {elapsedLabel(now - joinedAt)}
                </span>
              </>
            ) : (
              "Joining…"
            )}
          </p>
        </div>
        <div className={styles.roomActions}>
          {!fullscreenUnavailable ? (
            <button
              type="button"
              className={styles.roomIconButton}
              onClick={() => void toggleFullscreen()}
              aria-label={
                isFullscreen ? "Exit full screen" : "Enter full screen"
              }
            >
              {isFullscreen ? (
                <Minimize2 aria-hidden="true" />
              ) : (
                <Maximize2 aria-hidden="true" />
              )}
            </button>
          ) : null}
          {canEndForEveryone ? (
            <button
              type="button"
              className={styles.endButton}
              disabled={endingForEveryone}
              aria-busy={endingForEveryone}
              onClick={onEndForEveryone}
            >
              {endingForEveryone ? "Ending…" : "End meeting for everyone"}
            </button>
          ) : null}
        </div>
      </header>
      {state === "loading-script" || state === "connecting" ? (
        <p role="status" className={styles.roomStatus}>
          {state === "loading-script"
            ? "Loading the meeting room…"
            : "Connecting…"}
        </p>
      ) : null}
      {state === "error" ? (
        <div role="alert" className={styles.roomError}>
          <p className={styles.roomErrorTitle}>
            Could not connect to the meeting room.
          </p>
          {localOrigin ? (
            <p>
              For a local meeting server, open it once and accept the browser’s
              certificate warning, then return here and retry. The server will
              open in a new tab:{" "}
              <a href={localOrigin} target="_blank" rel="noopener noreferrer">
                Open local meeting server
              </a>
              .
            </p>
          ) : null}
          <button
            type="button"
            className={styles.roomGhostButton}
            onClick={() => {
              setState("loading-script");
              setRetryCount((count) => count + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : null}
      <div ref={containerRef} className={styles.roomStage} />
      <footer className={styles.roomFooter}>
        <span className={styles.roomFooterInfo}>
          {formatTime(now)} · {session.roomName}
        </span>
        <button
          type="button"
          className={styles.leaveButton}
          aria-label="Leave meeting"
          onClick={leave}
        >
          <PhoneOff aria-hidden="true" />
          Leave
        </button>
      </footer>
    </div>
  );
}
