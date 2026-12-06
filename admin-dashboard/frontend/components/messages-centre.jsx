// Messages centre: one place to read everything that comes in through the website
// (contact enquiries, job applications, CV submissions, employer vacancy requests).
// Data stays where each form stores it; the server combines it (/api/admin/message-centre).

const MESSAGE_FILTERS = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "contact", label: "Contact enquiries" },
  { id: "applications", label: "Applications & CVs" },
  { id: "employer", label: "Employer requests" },
  { id: "archived", label: "Archived" }
];

function messageCentreDate(value) {
  if (!value) return "";
  const date = new Date(String(value).includes("T") ? value : String(value).replace(" ", "T") + "Z");
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function matchesMessageFilter(item, filter) {
  if (filter === "archived") return item.status === "archived";
  if (item.status === "archived") return false;
  if (filter === "unread") return item.status === "unread";
  if (filter === "contact") return item.source === "contact" || item.source === "vacancy";
  if (filter === "applications") return item.source === "inbox";
  if (filter === "employer") return item.source === "employer";
  return true;
}

function MessagesCentre({ setView, onSummaryChange }) {
  const [items, setItems] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [filter, setFilter] = React.useState("all");
  const [query, setQuery] = React.useState("");
  const [activeKey, setActiveKey] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await window.HEYA_API.getMessageCentre();
      setItems(data.items || []);
      if (onSummaryChange) onSummaryChange(data.summary || null);
      setError("");
    } catch (err) {
      setError(err.message || "Unable to load messages.");
    } finally {
      setLoading(false);
    }
  }, [onSummaryChange]);

  React.useEffect(() => {
    load();
    const timer = window.setInterval(() => load(true), 30000);
    return () => window.clearInterval(timer);
  }, [load]);

  // Badge per filter: unread messages in it (Archived shows its total).
  const counts = React.useMemo(() => Object.fromEntries(
    MESSAGE_FILTERS.map((f) => [f.id, items.filter((item) => matchesMessageFilter(item, f.id) && (f.id === "archived" || item.status === "unread")).length])
  ), [items]);

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => matchesMessageFilter(item, filter)).filter((item) => {
      if (!q) return true;
      return [item.name, item.email, item.phone, item.company, item.subject, item.body, item.category]
        .some((value) => String(value || "").toLowerCase().includes(q));
    });
  }, [items, filter, query]);

  const active = items.find((item) => item.key === activeKey) || null;

  async function setStatus(item, status) {
    if (!item || !item.canChangeStatus) return;
    setBusy(true);
    try {
      const data = await window.HEYA_API.setMessageCentreStatus(item.source, item.id, status);
      setItems((current) => current.map((entry) => (entry.key === item.key && data.item ? data.item : entry)));
      if (onSummaryChange && data.summary) onSummaryChange(data.summary);
    } catch (err) {
      setError(err.message || "Unable to update this message.");
    } finally {
      setBusy(false);
    }
  }

  function openItem(item) {
    setActiveKey(item.key);
    if (item.status === "unread" && item.canChangeStatus) setStatus(item, "read");
  }

  return (
    <div className="page messages-centre">
      <div className="page-head">
        <div>
          <div className="mono eyebrow">Messages</div>
          <h1 className="page-title" style={{ marginTop: 8 }}>All incoming <em>messages</em></h1>
          <div className="page-sub">Contact enquiries, job applications, CV submissions and employer requests from the website, in one place.</div>
        </div>
        <button className="btn ghost sm" onClick={() => load()} disabled={loading}>{loading ? "Refreshing..." : "Refresh"}</button>
      </div>

      <div className="messages-toolbar">
        <div className="messages-filters" role="tablist" aria-label="Filter messages">
          {MESSAGE_FILTERS.map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              className={"messages-filter" + (filter === f.id ? " is-active" : "")}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              {counts[f.id] > 0 && <span className="messages-filter__count">{counts[f.id]}</span>}
            </button>
          ))}
        </div>
        <label className="messages-search">
          <I.Search />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email, company, message..." />
        </label>
      </div>

      {error && <div className="messages-error">{error}</div>}

      <div className={"messages-layout" + (active ? " has-active" : "")}>
        <div className="messages-list card" aria-label="Message list">
          {loading && items.length === 0 && <div className="messages-empty">Loading messages...</div>}
          {!loading && visible.length === 0 && <div className="messages-empty">No messages here yet.</div>}
          {visible.map((item) => (
            <button
              key={item.key}
              className={"messages-row" + (item.status === "unread" ? " is-unread" : "") + (item.key === activeKey ? " is-active" : "")}
              onClick={() => openItem(item)}
            >
              <span className={"messages-row__dot messages-row__dot--" + item.source} aria-hidden="true"></span>
              <span className="messages-row__main">
                <span className="messages-row__top">
                  <span className="messages-row__name">{item.name || item.email || "Unknown sender"}</span>
                  <span className="messages-row__time">{messageCentreDate(item.receivedAt)}</span>
                </span>
                <span className="messages-row__subject">{item.subject}</span>
                <span className="messages-row__meta">
                  <span className={"messages-tag messages-tag--" + item.source}>{item.category}</span>
                  {item.company && <span className="messages-row__company">{item.company}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>

        <div className="messages-reader card" aria-live="polite">
          {!active && (
            <div className="messages-empty messages-empty--reader">
              <I.Mail />
              <div>Select a message to read it.</div>
            </div>
          )}
          {active && (
            <div className="messages-reader__inner">
              <button className="btn ghost sm messages-back" onClick={() => setActiveKey(null)}>Back to list</button>
              <div className="messages-reader__head">
                <span className={"messages-tag messages-tag--" + active.source}>{active.category}</span>
                <h2 className="messages-reader__subject">{active.subject}</h2>
                <div className="messages-reader__time">Received {messageCentreDate(active.receivedAt)}</div>
              </div>

              <div className="messages-sender">
                <div className="messages-sender__name">{active.name || "Unknown sender"}</div>
                {active.company && <div>{active.company}</div>}
                {active.email && <a href={"mailto:" + active.email}>{active.email}</a>}
                {active.phone && <a href={"tel:" + String(active.phone).replace(/\s+/g, "")}>{active.phone}</a>}
              </div>

              {active.details && active.details.length > 0 && (
                <dl className="messages-details">
                  {active.details.map((row) => (
                    <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>
                  ))}
                </dl>
              )}

              <div className="messages-body">{active.body || <span className="messages-muted">No message text.</span>}</div>

              {active.files && active.files.length > 0 && (
                <div className="cluster">
                  {active.files.map((file) => (
                    <a key={file.url} className="btn ghost sm" href={file.url} target="_blank" rel="noreferrer">{file.label}</a>
                  ))}
                </div>
              )}

              <div className="messages-actions">
                {active.email && (
                  <a className="btn primary sm" href={"mailto:" + active.email + "?subject=" + encodeURIComponent("Re: " + (active.subject || "Your enquiry"))}>Reply by email</a>
                )}
                {active.canChangeStatus && active.status !== "unread" && (
                  <button className="btn ghost sm" disabled={busy} onClick={() => setStatus(active, "unread")}>Mark as unread</button>
                )}
                {active.canChangeStatus && active.status !== "archived" && (
                  <button className="btn ghost sm" disabled={busy} onClick={() => setStatus(active, "archived")}>Archive</button>
                )}
                {active.canChangeStatus && active.status === "archived" && (
                  <button className="btn ghost sm" disabled={busy} onClick={() => setStatus(active, "read")}>Move back to inbox</button>
                )}
                {active.source === "employer" && setView && (
                  <button className="btn ghost sm" onClick={() => setView("employers")}>Open in Employers</button>
                )}
              </div>
              {active.source === "employer" && (
                <div className="messages-muted">Employer requests are processed on the Employers page; they show here as unread while their status is "new".</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

window.MessagesCentre = MessagesCentre;
