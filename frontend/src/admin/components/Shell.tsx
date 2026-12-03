import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../lib/auth";
import { labelTableCells } from "../lib/cardTables";
import type { MessageList, OrderList, ReturnList, ReviewList } from "../lib/types";
import { useApi } from "../lib/useApi";

const icons = {
  home: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  orders: "M5 4h14l1 5H4l1-5zM4 9v11h16V9M9 13h6",
  products: "M12 3l9 4.5v9L12 21l-9-4.5v-9L12 3zM3 7.5l9 4.5 9-4.5M12 12v9",
  customers: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-5.5 6.5-5.5s6.5 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18.5 14.8c1.9.7 3 2.3 3 5.2",
  coupons: "M3 12V4h8l10 10-8 8L3 12zM8 8.5h.01",
  reports: "M4 20V10M10 20V4M16 20v-8M22 20H2",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  menu: "M4 7h16M4 12h16M4 17h16",
  reviews: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3z",
  messages: "M3.5 6h17v12h-17V6zM3.8 6.8L12 13l8.2-6.2",
  // a paper plane: mail the shop sends (Messages keeps the envelope, for mail it receives)
  emails: "M21.5 2.5L10.5 13.5M21.5 2.5l-6.8 19-4.2-8-8-4.2 19-6.8z",
  users: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
  returns: "M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  bell: "M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9zM10 20a2 2 0 0 0 4 0",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={icons[name]} />
    </svg>
  );
}

type Item = { label: string; to: string; icon: keyof typeof icons; match: (path: string) => boolean; badge?: number; submenu?: { label: string; to: string }[] };

// The frame around every screen: the black bar on top ("Howdy, …"), the dark menu on
// the left, and the page itself on the right.
export function Shell() {
  const { admin, logout } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  // The Orders menu item shows how many orders are waiting to be processed.
  const waiting = useApi<OrderList>("/admin/orders?status=processing&limit=1");
  const processing = waiting.data?.counts.processing ?? 0;

  // The Reviews menu item shows how many reviews are waiting for approval; the Reviews screen
  // announces every change so this number stays right without a page reload.
  const pendingReviews = useApi<ReviewList>("/admin/reviews?status=pending&limit=1");
  const reviewsWaiting = pendingReviews.data?.counts.pending ?? 0;
  const reloadReviews = pendingReviews.reload;
  useEffect(() => {
    window.addEventListener("admin:reviews-changed", reloadReviews);
    return () => window.removeEventListener("admin:reviews-changed", reloadReviews);
  }, [reloadReviews]);

  // Same for Messages: how many have not been read yet (from the blog's "Leave a Reply" form).
  const newMessages = useApi<MessageList>("/admin/messages?status=new&limit=1");
  const messagesNew = newMessages.data?.counts.new ?? 0;
  const reloadMessages = newMessages.reload;
  useEffect(() => {
    window.addEventListener("admin:messages-changed", reloadMessages);
    return () => window.removeEventListener("admin:messages-changed", reloadMessages);
  }, [reloadMessages]);

  // And for Returns: how many return requests nobody has looked at yet (from the "Return" button on delivered orders).
  // They show as a red bell in the top bar and as a number beside Returns in the menu, and go away once the Returns
  // screen has shown them. The screen announces what it did; the count is also fetched again every half minute
  // and when the tab is clicked back into, so a request that comes in while this is open shows up without a reload.
  const newReturns = useApi<ReturnList>("/admin/returns?status=new&limit=1");
  const returnsUnseen = newReturns.data?.counts.unseen ?? 0;
  const reloadReturns = newReturns.reload;
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") reloadReturns();
    };
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("admin:returns-changed", reloadReturns);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("admin:returns-changed", reloadReturns);
      window.removeEventListener("focus", refresh);
    };
  }, [reloadReturns]);

  useEffect(() => setOpen(false), [location.pathname]);

  // Phones show the record lists as cards, which need each cell to know its column heading (lib/cardTables.ts).
  // The lists appear and change after the page is drawn, so this watches the page and labels what is new.
  useEffect(() => {
    const root = document.querySelector("main.content") ?? document.body;
    let frame = 0;
    const run = () => {
      frame = 0;
      labelTableCells(root);
    };
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(run);
    });
    observer.observe(root, { childList: true, subtree: true });
    run();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  const items: Item[] = [
    { label: "Dashboard", to: "/", icon: "home", match: (path) => path === "/" },
    { label: "Orders", to: "/orders", icon: "orders", match: (path) => path.startsWith("/orders"), badge: processing },
    {
      label: "Products",
      to: "/products",
      icon: "products",
      match: (path) => path.startsWith("/products"),
      submenu: [
        { label: "All Products", to: "/products" },
        { label: "Add New", to: "/products/new" },
        { label: "Categories", to: "/products/categories" },
      ],
    },
    { label: "Customers", to: "/customers", icon: "customers", match: (path) => path.startsWith("/customers") },
    // The emails the shop sends to its customers (and the owner): a menu item of its own, right after Customers.
    { label: "Emails", to: "/emails", icon: "emails", match: (path) => path.startsWith("/emails") },
    { label: "Coupons", to: "/coupons", icon: "coupons", match: (path) => path.startsWith("/coupons") },
    { label: "Reports", to: "/reports", icon: "reports", match: (path) => path.startsWith("/reports") },
    // Customers' product reviews waiting to be approved...
    { label: "Reviews", to: "/reviews", icon: "reviews", match: (path) => path.startsWith("/reviews"), badge: reviewsWaiting },
    // ...the messages sent through the blog's "Leave a Reply" form...
    { label: "Messages", to: "/messages", icon: "messages", match: (path) => path.startsWith("/messages"), badge: messagesNew },
    // ...the people who can log in to this admin...
    { label: "Users", to: "/users", icon: "users", match: (path) => path.startsWith("/users") },
    // ...the return requests shoppers sent from My Account → Orders...
    { label: "Returns", to: "/returns", icon: "returns", match: (path) => path.startsWith("/returns"), badge: returnsUnseen },
    // ...and, last, the shop's settings.
    { label: "Settings", to: "/settings", icon: "settings", match: (path) => path.startsWith("/settings") },
  ];

  return (
    <>
      <div className="adminbar">
        <button type="button" className="menu-toggle" aria-label="Menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <svg className="icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d={icons.menu} />
          </svg>
        </button>
        <Link className="brand" to="/" aria-label="Bhumi Blend dashboard">
          <img src="/bb_logo_.png" alt="" width={40} height={38} />
          <span className="name">
            Bhumi Blend
            <small>Admin</small>
          </span>
        </Link>
        <span className="spacer" />
        {/* The red bell: only there while a return request is waiting to be looked at; it opens the Returns screen. */}
        {returnsUnseen > 0 && (
          <Link className="bell" to="/returns" aria-label={`${returnsUnseen} new return ${returnsUnseen === 1 ? "request" : "requests"}`} title={`${returnsUnseen} new return ${returnsUnseen === 1 ? "request" : "requests"}`}>
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d={icons.bell} />
            </svg>
            <span className="bell-count" aria-hidden="true">
              {returnsUnseen > 99 ? "99+" : returnsUnseen}
            </span>
          </Link>
        )}
        <a className="view-site" href="/" target="_blank" rel="noreferrer">
          View store
        </a>
        <span className="user">
          <span className="avatar" aria-hidden="true">
            {admin?.name?.trim().charAt(0) || "A"}
          </span>
          <span>{admin?.name}</span>
        </span>
        <button type="button" className="logout" onClick={logout}>
          Log out
        </button>
      </div>

      <nav className={`sidebar ${open ? "open" : ""}`} aria-label="Main">
        <ul>
          {items.map((item) => {
            const active = item.match(location.pathname);
            return (
              <li key={item.to} className={`item ${active ? "active" : ""}`}>
                <NavLink to={item.to} end={item.to === "/"} aria-current={active ? "page" : undefined}>
                  <Icon name={item.icon} />
                  <span className="label">{item.label}</span>
                  {item.badge ? <span className="count" aria-label={`${item.badge} waiting`}>{item.badge}</span> : null}
                </NavLink>
                {active && item.submenu && (
                  <div className="submenu">
                    {item.submenu.map((sub) => (
                      <Link key={sub.to} to={sub.to} className={location.pathname === sub.to ? "active" : ""}>
                        {sub.label}
                      </Link>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <main className="content">
        <Outlet />
      </main>
    </>
  );
}
