import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "../components/kit";
import { permissionsFor } from "../permissions";
import type { StaffRole } from "../types";
import { useSessionState, visibleNav, type PageId } from "./session";

const ROLE_LABEL: Record<StaffRole, string> = {
  SUPER_ADMIN: "Super Admin",
  LICENCE_ADMIN: "Licence Admin",
  OPERATOR: "Operator",
  AUDITOR: "Auditor",
};

const PAGE_TITLE: Record<PageId, string> = {
  dashboard: "Executive Dashboard",
  licences: "Licence Registry",
  shifts: "Customer Shifts & Sites",
  ai: "AI & Self-Healing Command Center",
  oem: "OEM & OS Readiness Radar",
  reports: "Management Reports & BI",
  releases: "Releases & Cloud Health",
  staff: "Staff & Roles",
  audit: "Audit Trail",
};

export function Shell({
  page,
  onNavigate,
  children,
}: {
  page: PageId;
  onNavigate: (page: PageId) => void;
  children: ReactNode;
}) {
  const { session, signOut } = useSessionState();
  const role = session?.role ?? null;
  const items = visibleNav(role);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setDrawerOpen(false);
  }, [page]);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  const groups = ["Operations", "Intelligence & Fleet", "Governance"] as const;

  return (
    <div className="admin-root">
      <div className="admin-shell">
        {drawerOpen ? (
          <div
            className="admin-nav-scrim"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
        ) : null}

        <aside
          id="admin-sidebar-drawer"
          className={drawerOpen ? "admin-sidebar is-open" : "admin-sidebar"}
          aria-label="Command Center Sidebar"
        >
          <div className="admin-brand">
            <div className="admin-brand__row">
              <img
                src="/brand/cyvoriq-logo.png"
                alt="CYVORIQ Solutions"
                className="admin-logo"
                width={38}
                height={38}
              />
              <div>
                <div className="admin-brand__mark">CYVRA MOBILE</div>
                <div className="admin-brand__sub">Enterprise Admin</div>
              </div>
              <button
                type="button"
                className="admin-sidebar__close"
                aria-label="Close navigation menu"
                onClick={() => setDrawerOpen(false)}
              >
                ×
              </button>
            </div>
          </div>

          <nav className="admin-nav" aria-label="Admin sections">
            {groups.map((group) => {
              const groupItems = items.filter((item) => item.group === group);
              if (groupItems.length === 0) return null;
              return (
                <div key={group} className="admin-nav__group">
                  <div className="admin-nav__label">{group}</div>
                  {groupItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="admin-nav__item"
                      aria-current={page === item.id ? "page" : undefined}
                      onClick={() => {
                        onNavigate(item.id);
                        setDrawerOpen(false);
                      }}
                    >
                      <span className="admin-nav__icon" aria-hidden="true">
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              );
            })}
            {items.length === 0 ? (
              <p className="muted" style={{ padding: "8px 10px", fontSize: 12 }}>
                This session holds no permissions, so there is nothing to open.
              </p>
            ) : null}
          </nav>

          <div className="admin-sidebar__foot">
            <div className="admin-sidebar__role">
              {role ? ROLE_LABEL[role] : "No role"}
              {session?.isSuperAdmin ? " · Super Admin" : null}
            </div>
            <div className="admin-sidebar__email">{session?.email ?? "—"}</div>
            <button
              type="button"
              className="btn btn--sm btn--block admin-signout-btn"
              onClick={signOut}
            >
              Sign out
            </button>
          </div>
        </aside>

        <div className="admin-main">
          <header className="admin-topbar">
            <div className="admin-topbar__left">
              <button
                type="button"
                className="btn btn--sm admin-menu-btn"
                aria-expanded={drawerOpen}
                aria-controls="admin-sidebar-drawer"
                aria-label="Open navigation menu"
                onClick={() => setDrawerOpen((v) => !v)}
              >
                Menu
              </button>
              <img
                src="/brand/cyvoriq-logo.png"
                alt=""
                aria-hidden="true"
                className="admin-logo admin-topbar__mobile-logo"
                width={28}
                height={28}
              />
              <div className="admin-topbar__titles">
                <h1 className="admin-topbar__title">{PAGE_TITLE[page]}</h1>
                <div className="admin-topbar__meta">
                  {role ? (
                    <>
                      Signed in as {session?.email} · {ROLE_LABEL[role]}
                    </>
                  ) : (
                    "No role is attached to this session."
                  )}
                </div>
              </div>
            </div>
            <div className="row row--wrap admin-topbar__badges">
              {role ? (
                <span className="badge badge--neutral" title={capabilities(role)}>
                  {permissionsFor(role).length} permissions
                </span>
              ) : null}
              <Badge
                view={{
                  text: session?.isSuperAdmin ? "Super Admin seat" : "Staff seat",
                  tone: "blue",
                }}
              />
            </div>
          </header>

          <main className="admin-content">
            <div className="admin-container">{children}</div>
          </main>
        </div>
      </div>
    </div>
  );
}

/** Hover text for the permission count - the count alone is not the answer. */
function capabilities(role: StaffRole): string {
  return permissionsFor(role).join(", ");
}
