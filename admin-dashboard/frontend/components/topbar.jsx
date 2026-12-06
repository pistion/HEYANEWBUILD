// Notification timestamps are stored as ISO dates (UTC) in career_notifications.created_at.
function parseNotificationDate(value) {
  if (!value) return null;
  const text = String(value);
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : text.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? null : date;
}

function notificationDayLabel(value) {
  const date = parseNotificationDate(value);
  if (!date) return "Earlier";
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(new Date()) - startOf(date)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function notificationTimeLabel(value) {
  const date = parseNotificationDate(value);
  return date ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : "";
}

function Topbar({
  view,
  onLogout,
  loggingOut,
  notifications = [],
  notificationSummary = {},
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onDeleteNotification,
  settings,
  messages = [],
  messageSummary = {},
  positions = [],
  onMessagesChanged,
  onNotificationsOpenChange,
  onMessagesOpenChange,
  onMessageModalOpenChange,
  messageCentreUnread = 0,
  onOpenMessageCentre
}) {
  const [notificationsOpen, setNotificationsOpen] = React.useState(false);
  const [messagesOpen, setMessagesOpen] = React.useState(false);
  const [activeMessage, setActiveMessage] = React.useState(null);
  const labels = {
    dashboard:    "Dashboard",
    employers:    "Employers",
    requisitions: "Requisitions",
    positions:    "Positions",
    applicants:   "Applicants",
    screening:    "Screening",
    shortlist:    "Shortlist",
    interviews:   "Interviews",
    offers:       "Offers",
    talent:       "Talent Pool",
    reports:      "Reports",
    settings:     "Accounts",
    messages:     "Messages",
  };
  const notificationCount = React.useMemo(
    () => Number(notificationSummary.unread || notifications.filter((item) => item.status === "unread").length || 0),
    [notificationSummary.unread, notifications]
  );
  const unreadMessageCount = React.useMemo(
    () => Number(messageSummary.unread || messages.filter((item) => item.status === "unread").length || 0),
    [messageSummary.unread, messages]
  );
  const visibleMessages = React.useMemo(
    () => messages.filter((item) => item.status !== "archived").slice(0, 8),
    [messages]
  );

  React.useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      if (activeMessage) {
        setActiveMessage(null);
        return;
      }
      setNotificationsOpen(false);
      setMessagesOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeMessage]);

  React.useEffect(() => {
    if (onNotificationsOpenChange) onNotificationsOpenChange(notificationsOpen);
  }, [notificationsOpen, onNotificationsOpenChange]);

  React.useEffect(() => {
    if (onMessagesOpenChange) onMessagesOpenChange(messagesOpen);
  }, [messagesOpen, onMessagesOpenChange]);

  React.useEffect(() => {
    if (onMessageModalOpenChange) onMessageModalOpenChange(Boolean(activeMessage));
  }, [activeMessage, onMessageModalOpenChange]);

  const openMessage = React.useCallback(async (message) => {
    setActiveMessage(message);
    setMessagesOpen(false);
    setNotificationsOpen(false);
    if (message.status !== "unread") return;

    try {
      const response = await window.HEYA_API.markMessageRead(message.id);
      if (response.message) setActiveMessage(response.message);
      if (onMessagesChanged) await onMessagesChanged();
    } catch (err) {
      console.warn("Unable to mark inbox message as read.", err);
    }
  }, [onMessagesChanged]);

  function replaceActiveMessage(message) {
    if (message) setActiveMessage(message);
  }

  const markNotificationRead = React.useCallback(async (item) => {
    if (!item || !onMarkNotificationRead) return;
    await onMarkNotificationRead(item.id);
  }, [onMarkNotificationRead]);

  const deleteNotification = React.useCallback(async (item) => {
    if (!item || !onDeleteNotification) return;
    if (!window.confirm(`Delete notification "${item.title || "this notification"}"?`)) return;
    await onDeleteNotification(item.id);
  }, [onDeleteNotification]);

  return (
    <header className="topbar">
      <nav className="crumbs" aria-label="Breadcrumb"><span>HEYA</span><I.ChevronRight className="crumbs__sep" /><b>{labels[view] || ""}</b></nav>
      <label className="searchbar">
        <I.Search />
        <input placeholder="Search positions, applicants, notes..." />
        <span className="kbd">⌘K</span>
      </label>
      <div className="topbar-actions">
        {onOpenMessageCentre && (
          <button
            className={"icon-btn messages-btn" + (view === "messages" ? " is-active" : "")}
            title="Messages"
            aria-label={messageCentreUnread > 0 ? `Messages, ${messageCentreUnread} unread` : "Messages"}
            onClick={() => {
              setNotificationsOpen(false);
              setMessagesOpen(false);
              onOpenMessageCentre();
            }}
          >
            <I.Mail />
            {messageCentreUnread > 0 && <sup className="notif-count">{messageCentreUnread > 9 ? "9+" : messageCentreUnread}</sup>}
          </button>
        )}
        <div className="notifications-wrap">
          <button className="icon-btn notifications-btn" title="Notifications" onClick={() => {
            setNotificationsOpen((value) => !value);
            setMessagesOpen(false);
          }}>
            <I.Bell />
            {notificationCount > 0 && <sup className="notif-count">{notificationCount > 9 ? "9+" : notificationCount}</sup>}
          </button>
          {notificationsOpen && (
            <>
              <div className="menu-scrim" onClick={() => setNotificationsOpen(false)} />
              <div className="notifications-menu">
                <div className="notifications-menu__head">
                  <div style={{ fontWeight: 600 }}>Notifications</div>
                  <div className="notifications-menu__head-actions">
                    <span className="mono" style={{ fontSize: 10, color: "var(--muted)" }}>{notificationCount} unread</span>
                    {notificationCount > 0 && onMarkAllNotificationsRead && (
                      <button className="notifications-mark-all" onClick={() => onMarkAllNotificationsRead()}>Mark all as read</button>
                    )}
                  </div>
                </div>
                {notifications.length === 0 && (
                  <div className="notifications-empty">No new dashboard notifications.</div>
                )}
                {notifications.map((item, index) => (
                  <React.Fragment key={item.id}>
                  {(index === 0 || notificationDayLabel(notifications[index - 1].createdAt) !== notificationDayLabel(item.createdAt)) && (
                    <div className="notifications-group">{notificationDayLabel(item.createdAt)}</div>
                  )}
                  <div className={"notifications-item " + (item.status === "read" ? "is-read" : "")}>
                    <span className={"notifications-item__pill notifications-item__pill--" + (item.status === "unread" ? (item.tone || "info") : "read")}></span>
                    <div style={{ minWidth: 0 }}>
                      <div className="notifications-item__title">{item.title}</div>
                      <div className="notifications-item__detail">{item.detail}</div>
                      <div className="notifications-item__time">{notificationTimeLabel(item.createdAt)}</div>
                      <div className="notifications-item__actions">
                        <button onClick={() => markNotificationRead(item)} disabled={item.status === "read"}>Mark as read</button>
                        <button onClick={() => deleteNotification(item)}>Delete</button>
                      </div>
                    </div>
                  </div>
                  </React.Fragment>
                ))}
              </div>
            </>
          )}
        </div>
        <button className="btn ghost sm" onClick={onLogout} disabled={loggingOut}>
          {loggingOut ? "Signing out..." : "Logout"}
        </button>
      </div>

      {activeMessage && (
        <InboxMessageModal
          message={activeMessage}
          positions={positions}
          onClose={() => setActiveMessage(null)}
          onMessageUpdate={replaceActiveMessage}
          onMessagesChanged={onMessagesChanged}
        />
      )}
    </header>
  );
}

function InboxMessageModal({ message, positions = [], onClose, onMessageUpdate, onMessagesChanged }) {
  const openPositions = React.useMemo(
    () => positions.filter((position) => position.status === "published"),
    [positions]
  );
  const [talentDraft, setTalentDraft] = React.useState({
    title: message.desiredRoles || message.subject || "",
    location: message.currentLocation || "",
    skills: message.industries || "",
    yearsExperience: message.yearsExperience || ""
  });
  const [positionId, setPositionId] = React.useState(message.positionId || (openPositions[0]?.id || ""));
  const [busy, setBusy] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    setTalentDraft({
      title: message.desiredRoles || message.subject || "",
      location: message.currentLocation || "",
      skills: message.industries || "",
      yearsExperience: message.yearsExperience || ""
    });
    setPositionId(message.positionId || (openPositions[0]?.id || ""));
    setNotice("");
    setError("");
  }, [message.id]);

  async function handleTalentPool() {
    setBusy("talent");
    setError("");
    setNotice("");
    try {
      const response = await window.HEYA_API.addMessageToTalentPool(message.id, {
        title: talentDraft.title,
        currentLocation: talentDraft.location,
        skills: talentDraft.skills,
        yearsExperience: talentDraft.yearsExperience,
        notes: message.body
      });
      if (response.message && onMessageUpdate) onMessageUpdate(response.message);
      setNotice("Added to the talent pool.");
      if (onMessagesChanged) await onMessagesChanged();
    } catch (err) {
      setError(err.message || "Unable to add this person to the talent pool.");
    } finally {
      setBusy("");
    }
  }

  async function handleAttachToJob() {
    if (!positionId) {
      setError("Choose a published job advert first.");
      return;
    }
    setBusy("job");
    setError("");
    setNotice("");
    try {
      const response = await window.HEYA_API.attachMessageToJob(message.id, {
        positionId,
        currentLocation: talentDraft.location,
        yearsExperience: talentDraft.yearsExperience,
        notes: message.body
      });
      if (response.message && onMessageUpdate) onMessageUpdate(response.message);
      setNotice("Attached as an application.");
      if (onMessagesChanged) await onMessagesChanged();
    } catch (err) {
      setError(err.message || "Unable to attach this application.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="publish-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="edit-modal inbox-modal">
        <div className="edit-modal-head">
          <div>
            <div className="mono eyebrow">Message reading form</div>
            <div className="edit-modal-title">{message.subject || "Inbox message"}</div>
          </div>
          <button className="icon-btn" onClick={onClose} title="Close">x</button>
        </div>
        <div className="edit-modal-body">
          <div className="inbox-modal-grid">
            <div className="stack" style={{ gap: 12 }}>
              <div className="inbox-read-card">
                <div className="mono eyebrow">Sender</div>
                <div className="inbox-read-card__name">{message.name}</div>
                <div className="inbox-read-card__line">{message.email || "No email provided"}</div>
                <div className="inbox-read-card__line">{message.phone || "No phone provided"}</div>
              </div>
              <InboxField label="Message">
                <textarea className="ifield" rows="10" value={message.body || ""} readOnly />
              </InboxField>
              <div className="cluster">
                {message.cvFile?.downloadUrl && <a className="btn accent sm" href={message.cvFile.downloadUrl} target="_blank" rel="noreferrer">Download CV</a>}
                {message.coverLetterFile?.downloadUrl && <a className="btn ghost sm" href={message.coverLetterFile.downloadUrl} target="_blank" rel="noreferrer">Cover letter</a>}
              </div>
            </div>

            <div className="stack" style={{ gap: 12 }}>
              <div className="inbox-link-status">
                <div>
                  <div className="mono eyebrow">Inbox state</div>
                  <div className="inbox-link-status__title">{message.status === "unread" ? "Unread" : "Read"}</div>
                </div>
                <span className="status-badge status-ready">{message.kind}</span>
              </div>

              {(message.linkedTalent || message.linkedApplicant) && (
                <div className="hint-box">
                  {message.linkedTalent && <div>Talent pool: {message.linkedTalent.name}</div>}
                  {message.linkedApplicant && <div>Application: {message.linkedApplicant.name} - {message.linkedApplicant.positionTitle}</div>}
                </div>
              )}

              <div className="inbox-action-panel">
                <div className="mono eyebrow">Add to talent pool</div>
                <InboxField label="Talent title / desired roles">
                  <input className="ifield" value={talentDraft.title} onChange={(e) => setTalentDraft({ ...talentDraft, title: e.target.value })} />
                </InboxField>
                <InboxField label="Location">
                  <input className="ifield" value={talentDraft.location} onChange={(e) => setTalentDraft({ ...talentDraft, location: e.target.value })} />
                </InboxField>
                <InboxField label="Industries / skills">
                  <input className="ifield" value={talentDraft.skills} onChange={(e) => setTalentDraft({ ...talentDraft, skills: e.target.value })} />
                </InboxField>
                <InboxField label="Experience">
                  <input className="ifield" value={talentDraft.yearsExperience} onChange={(e) => setTalentDraft({ ...talentDraft, yearsExperience: e.target.value })} />
                </InboxField>
                <button className="btn accent sm" onClick={handleTalentPool} disabled={busy === "talent"}>
                  {busy === "talent" ? "Adding..." : message.linkedTalent ? "Update talent link" : "Add to talent pool"}
                </button>
              </div>

              <div className="inbox-action-panel">
                <div className="mono eyebrow">Attach to open job advert</div>
                <select className="ifield" value={positionId} onChange={(e) => setPositionId(e.target.value)} disabled={openPositions.length === 0}>
                  {openPositions.length === 0 && <option value="">No published job adverts</option>}
                  {openPositions.map((position) => (
                    <option key={position.id} value={position.id}>{position.title}</option>
                  ))}
                </select>
                <button className="btn primary sm" onClick={handleAttachToJob} disabled={busy === "job" || openPositions.length === 0}>
                  {busy === "job" ? "Attaching..." : message.linkedApplicant ? "Update application link" : "Attach application"}
                </button>
              </div>

              {(notice || error) && (
                <div className={"inbox-action-status " + (error ? "is-error" : "is-success")}>
                  {error || notice}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="edit-modal-foot">
          <span style={{ fontSize: 12, color: "var(--muted)" }}>Received {message.receivedAt || message.createdAt || "recently"}</span>
          <div className="cluster">
            <button className="btn" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function InboxField({ label, children }) {
  return (
    <label className="inbox-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

window.Topbar = Topbar;
