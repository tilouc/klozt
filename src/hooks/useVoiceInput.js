import { useCallback, useEffect, useRef, useState } from "react";

function getSpeechRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/**
 * Push-to-Talk & click-to-dictate voice input powered by Chrome's local
 * Web Speech API (zero extra API keys, instant interim transcription).
 */
export function useVoiceInput({ onTranscript, onFinal, lang } = {}) {
  const supported = Boolean(getSpeechRecognitionCtor());
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");

  const recRef = useRef(null);
  const finalBufferRef = useRef("");
  const onTranscriptRef = useRef(onTranscript);
  const onFinalRef = useRef(onFinal);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
    onFinalRef.current = onFinal;
  }, [onTranscript, onFinal]);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (!rec) return;
    try {
      rec.stop();
    } catch {
      // ignore if already stopped
    }
  }, []);

  const start = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError("voice input is not supported in this browser.");
      return;
    }

    if (recRef.current) {
      try {
        recRef.current.abort();
      } catch {
        // ignore
      }
      recRef.current = null;
    }

    setError("");
    setInterim("");
    finalBufferRef.current = "";

    const rec = new Ctor();
    rec.lang = lang || navigator.language || "en-US";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setListening(true);
    };

    rec.onresult = (event) => {
      let finals = "";
      let live = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const chunk = event.results[i]?.[0]?.transcript || "";
        if (event.results[i].isFinal) finals += chunk;
        else live += chunk;
      }
      finalBufferRef.current = finals.trim();
      const combined = [finals.trim(), live.trim()].filter(Boolean).join(" ").trim();
      setInterim(combined);
      if (combined) onTranscriptRef.current?.(combined);
    };

    rec.onerror = (event) => {
      const code = event?.error || "unknown";
      if (code === "not-allowed" || code === "service-not-allowed") {
        setError("microphone permission blocked — allow microphone for klozt in chrome settings.");
      } else if (code === "no-speech") {
        setError("no speech heard — hold the mic button and speak.");
      } else if (code !== "aborted") {
        setError(`voice error (${code}).`);
      }
    };

    rec.onend = () => {
      recRef.current = null;
      setListening(false);
      const committed = (finalBufferRef.current || "").trim();
      setInterim("");
      if (committed) {
        onFinalRef.current?.(committed);
      }
    };

    recRef.current = rec;
    try {
      rec.start();
    } catch (err) {
      recRef.current = null;
      setListening(false);
      setError(err?.message || "could not start microphone.");
    }
  }, [lang]);

  const toggle = useCallback(() => {
    if (listening) stop();
    else start();
  }, [listening, start, stop]);

  useEffect(() => () => {
    if (recRef.current) {
      try {
        recRef.current.abort();
      } catch {
        // ignore
      }
      recRef.current = null;
    }
  }, []);

  return {
    supported,
    listening,
    interim,
    error,
    start,
    stop,
    toggle,
    clearError: () => setError(""),
  };
}
