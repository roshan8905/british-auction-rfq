import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";

function GavelIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.5 3.5 20 10l-3.8 3.8-6.5-6.5 3.8-3.8Z" />
      <path d="m10.8 6.2-7 7L8 17.4l7-7" />
      <path d="M3 21h9" />
    </svg>
  );
}

export function Layout({ children }: { children?: ReactNode }) {
  const location = useLocation();

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="container topbar-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">
              <GavelIcon />
            </span>
            <span className="brand-text">
              <strong>BidForge</strong>
              <small>British Auction RFQ</small>
            </span>
          </Link>

          <nav className="topnav">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `topnav-link ${isActive || location.pathname.startsWith("/rfqs/") ? "is-active" : ""}`
              }
            >
              Auctions
            </NavLink>
            <Link to="/rfqs/new" className="btn btn-primary btn-sm">
              <span aria-hidden="true">+</span> New RFQ
            </Link>
          </nav>
        </div>
      </header>

      <main className="container page">{children ?? <Outlet />}</main>

      <footer className="site-footer">
        <div className="container site-footer-inner">
          <span>BidForge · British Auction RFQ</span>
          <span>Transparent bidding · Automatic extensions · Hard forced close</span>
        </div>
      </footer>
    </div>
  );
}
