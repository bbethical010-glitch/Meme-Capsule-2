import React, { useCallback, useEffect, useRef, useState } from "react";

interface HoldToConfirmButtonProps {
  label: string;
  holdingLabel?: string;
  hotkeyHint?: string;
  enableShiftBHotkey?: boolean;
  disabled?: boolean;
  busy?: boolean;
  holdDurationMs?: number;
  accentColor?: string;
  backgroundColor?: string;
  textColor?: string;
  title?: string;
  onConfirm: () => void;
  onCancelHold?: () => void;
}

export default function HoldToConfirmButton({
  label,
  holdingLabel = "HOLD TO CONFIRM",
  hotkeyHint,
  enableShiftBHotkey = false,
  disabled = false,
  busy = false,
  holdDurationMs = 1400,
  accentColor = "#34C759",
  backgroundColor = "#14261a",
  textColor = "#34C759",
  title,
  onConfirm,
  onCancelHold
}: HoldToConfirmButtonProps) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);

  const holdingRef = useRef(false);
  const triggeredRef = useRef(false);
  const startTimeRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const onConfirmRef = useRef(onConfirm);
  const onCancelRef = useRef(onCancelHold);

  useEffect(() => {
    onConfirmRef.current = onConfirm;
    onCancelRef.current = onCancelHold;
  }, [onConfirm, onCancelHold]);

  const stopHold = useCallback((notifyCancel: boolean) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const wasHolding = holdingRef.current;
    const hadTriggered = triggeredRef.current;
    holdingRef.current = false;
    triggeredRef.current = false;
    setHolding(false);
    setProgress(0);

    if (notifyCancel && wasHolding && !hadTriggered && onCancelRef.current) {
      onCancelRef.current();
    }
  }, []);

  const tick = useCallback(() => {
    if (!holdingRef.current || triggeredRef.current) return;
    const elapsed = performance.now() - startTimeRef.current;
    const pct = Math.min(100, (elapsed / holdDurationMs) * 100);
    setProgress(pct);

    if (pct >= 100) {
      triggeredRef.current = true;
      holdingRef.current = false;
      setHolding(false);
      setProgress(0);
      rafRef.current = null;
      onConfirmRef.current();
      return;
    }

    rafRef.current = window.requestAnimationFrame(tick);
  }, [holdDurationMs]);

  const beginHold = useCallback(() => {
    if (disabled || busy || holdingRef.current) return;
    triggeredRef.current = false;
    holdingRef.current = true;
    startTimeRef.current = performance.now();
    setHolding(true);
    setProgress(0);
    rafRef.current = window.requestAnimationFrame(tick);
  }, [disabled, busy, tick]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  // Optional Shift+B global hold hotkey (disabled while typing inside form controls)
  useEffect(() => {
    if (!enableShiftBHotkey || disabled || busy) return;

    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (e.shiftKey && (e.key === "B" || e.key === "b") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) {
          beginHold();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "B" || e.key === "b" || e.key === "Shift") {
        stopHold(true);
      }
    };

    const handleWindowBlur = () => stopHold(false);

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [enableShiftBHotkey, disabled, busy, beginHold, stopHold]);

  const pctRounded = Math.round(progress);
  const isBlocked = disabled || busy;

  return (
    <button
      type="button"
      disabled={isBlocked}
      title={title}
      onMouseDown={(e) => {
        if (e.button === 0) beginHold();
      }}
      onMouseUp={() => stopHold(true)}
      onMouseLeave={() => stopHold(true)}
      onTouchStart={(e) => {
        e.preventDefault();
        beginHold();
      }}
      onTouchEnd={() => stopHold(true)}
      onTouchCancel={() => stopHold(true)}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          beginHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          stopHold(true);
        }
      }}
      onBlur={() => stopHold(true)}
      style={{
        position: "relative",
        overflow: "hidden",
        background: isBlocked ? "#1b1b1b" : backgroundColor,
        border: `2px solid ${isBlocked ? "#3a3a3a" : accentColor}`,
        color: isBlocked ? "#666" : textColor,
        padding: "8px 14px",
        fontFamily: "Anton",
        fontSize: "12px",
        letterSpacing: "0.4px",
        cursor: isBlocked ? "not-allowed" : "pointer",
        userSelect: "none",
        WebkitTouchCallout: "none",
        display: "inline-flex",
        alignItems: "center",
        gap: "8px",
        boxShadow: isBlocked ? "none" : `2px 2px 0px ${accentColor}`
      }}
    >
      {/* Smooth Hold Progress Fill */}
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          bottom: 0,
          width: `${progress}%`,
          background: accentColor,
          opacity: 0.28,
          transition: holding ? "none" : "width 0.12s ease-out",
          pointerEvents: "none"
        }}
      />
      <span style={{ position: "relative", zIndex: 1 }}>
        {holding ? `${holdingLabel} (${pctRounded}%)` : label}
      </span>
      {hotkeyHint && !holding && !isBlocked && (
        <span
          style={{
            position: "relative",
            zIndex: 1,
            fontSize: "10px",
            fontFamily: "monospace",
            background: "rgba(0,0,0,0.45)",
            padding: "1px 5px",
            border: `1px solid ${accentColor}66`,
            borderRadius: "2px"
          }}
        >
          {hotkeyHint}
        </span>
      )}
    </button>
  );
}
