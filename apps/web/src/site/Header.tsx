import { useEffect, useRef, useState } from "react";
import { Link, usePath } from "./router";

const howItWorks = [
  { href: "/how-it-works", label: "How It Works" },
  { href: "/device-verification", label: "Device Verification" },
  { href: "/sanitization", label: "Sanitization" },
  { href: "/reports", label: "Reports" },
];

export function Header(props: { signedIn?: boolean }) {
  const path = usePath();
  const [open, setOpen] = useState(false);
  const [dropOpen, setDropOpen] = useState(false);
  const dropRef = useRef<HTMLDivElement>(null);

  const isHowItWorksActive = howItWorks.some((item) => item.href === path);

  useEffect(() => {
    setOpen(false);
    setDropOpen(false);
  }, [path]);

  useEffect(() => {
    if (!dropOpen && !open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setDropOpen(false);
        setOpen(false);
      }
    }

    function onPointerDown(event: MouseEvent) {
      if (dropRef.current && !dropRef.current.contains(event.target as Node)) {
        setDropOpen(false);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [dropOpen, open]);

  function closeAll() {
    setOpen(false);
    setDropOpen(false);
  }

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="site-brand" onClick={closeAll}>
          <img
            src="/brand/cyvoriq-logo.png"
            alt="CYVORIQ Solutions — CYVRA Mobile"
            className="site-logo"
            width={44}
            height={44}
          />
          <span className="site-brand-text">
            <strong>CYVRA Mobile</strong>
            <small>CYVORIQ Solutions Pvt. Ltd.</small>
          </span>
        </Link>

        <button
          type="button"
          className="site-menu-btn"
          aria-expanded={open}
          aria-controls="site-primary-nav"
          aria-label={open ? "Close navigation menu" : "Open navigation menu"}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Close" : "Menu"}
        </button>

        <nav
          id="site-primary-nav"
          className={open ? "site-nav is-open" : "site-nav"}
          aria-label="Primary"
        >
          <Link
            href="/"
            aria-current={path === "/" ? "page" : undefined}
            onClick={closeAll}
          >
            Home
          </Link>
          <Link
            href="/platform"
            aria-current={path === "/platform" ? "page" : undefined}
            onClick={closeAll}
          >
            Platform
          </Link>
          <div
            ref={dropRef}
            className={dropOpen ? "site-drop is-open" : "site-drop"}
          >
            <button
              type="button"
              className={
                isHowItWorksActive ? "site-drop-btn is-active" : "site-drop-btn"
              }
              aria-expanded={dropOpen}
              aria-controls="how-it-works-submenu"
              onClick={() => setDropOpen((value) => !value)}
            >
              How It Works
            </button>
            <div id="how-it-works-submenu" className="site-drop-panel">
              {howItWorks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={path === item.href ? "page" : undefined}
                  onClick={closeAll}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>
          <Link
            href="/station"
            aria-current={path === "/station" ? "page" : undefined}
            onClick={closeAll}
          >
            CYVRA Station
          </Link>
          <Link
            href="/industries"
            aria-current={path === "/industries" ? "page" : undefined}
            onClick={closeAll}
          >
            Industries
          </Link>
          <Link
            href="/resources"
            aria-current={path === "/resources" ? "page" : undefined}
            onClick={closeAll}
          >
            Resources
          </Link>
        </nav>

        <div className="site-actions">
          {props.signedIn ? (
            <Link href="/dashboard" className="btn btn-primary" onClick={closeAll}>
              Workspace
            </Link>
          ) : (
            <Link
              href="/create-account"
              className="btn btn-primary"
              onClick={closeAll}
            >
              Get Started
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
