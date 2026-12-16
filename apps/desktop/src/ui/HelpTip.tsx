import { useEffect, useId, useRef, useState } from "react";
import "./HelpTip.css";

interface HelpTipProps {
  /** Short accessible name describing what this "?" explains, e.g. "About Live Auto-Watcher". */
  label: string;
  /** Plain-English title shown inside the explanation card. */
  heading: string;
  /** Plain-English explanation shown on mouse hover, focus, or click. */
  explanation: string;
  /** Optional placement relative to the "?" trigger. */
  align?: "left" | "right" | "center";
}

/**
 * WCAG 1.4.13 compliant plain-English toggletip ("?") for explaining processes
 * on hover, keyboard focus, or click without cluttering the workspace.
 * Dismissible via Escape, hover-safe, and persistent while hovered/focused.
 */
export function HelpTip({ label, heading, explanation, align = "center" }: HelpTipProps) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const tipId = useId();
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setPinned(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setPinned(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  return (
    <span
      ref={rootRef}
      className="cyv-helptip-wrap"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        if (!pinned) setOpen(false);
      }}
    >
      <button
        type="button"
        className="cyv-helptip-btn"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        title={`${heading}: ${explanation}`}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (!pinned) setOpen(false);
        }}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((prev) => {
            const next = !prev;
            setOpen(next);
            return next;
          });
        }}
      >
        ?
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className={`cyv-helptip-card cyv-helptip-align-${align}`}
        >
          <strong className="cyv-helptip-heading">{heading}</strong>
          <span className="cyv-helptip-body">{explanation}</span>
        </span>
      )}
    </span>
  );
}
