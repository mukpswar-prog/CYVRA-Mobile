import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

export function currentPath(): string {
  const raw = window.location.pathname.replace(/\/+$/, "");
  return raw === "" ? "/" : raw;
}

function scrollToHash(hash: string) {
  const id = hash.replace(/^#/, "");
  if (!id) return false;
  const target = document.getElementById(id);
  if (!target) return false;
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({
    behavior: reduceMotion ? "auto" : "smooth",
    block: "start",
  });
  return true;
}

export function navigate(to: string) {
  const [rawPath, hashPart] = to.split("#");
  const normalizedTarget = (rawPath || "/").replace(/\/+$/, "") || "/";
  const hash = hashPart ? `#${hashPart}` : "";

  if (normalizedTarget === currentPath() && !hash) return;

  window.history.pushState({}, "", `${normalizedTarget}${hash}`);
  window.dispatchEvent(new PopStateEvent("popstate"));

  if (hash) {
    // Allow React to commit route changes before scrolling to the target section.
    window.requestAnimationFrame(() => {
      if (!scrollToHash(hash)) {
        window.setTimeout(() => {
          scrollToHash(hash);
        }, 60);
      }
    });
    return;
  }

  window.scrollTo(0, 0);
}

export function usePath(): string {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    function onChange() {
      setPath(currentPath());
    }
    window.addEventListener("popstate", onChange);
    return () => window.removeEventListener("popstate", onChange);
  }, []);
  return path;
}

export function Link(props: {
  href: string;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
  "aria-current"?: "page" | "step" | "location" | "date" | "time" | "true" | "false";
}) {
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    props.onClick?.();
    navigate(props.href);
  }
  return (
    <a
      href={props.href}
      className={props.className}
      aria-current={props["aria-current"]}
      onClick={onClick}
    >
      {props.children}
    </a>
  );
}
