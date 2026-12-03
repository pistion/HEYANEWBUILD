// Sidebar nav with brand mark and settings link.
function Sidebar({ view, setView, counts }) {
  const items = [
    { id: "dashboard", label: "Dashboard", Icon: I.Home },
    { id: "employers", label: "Employers", Icon: I.Building, count: counts.employers },
    { id: "requisitions", label: "Requisitions", Icon: I.Check, count: counts.requisitions },
    { id: "positions", label: "Positions", Icon: I.Briefcase, count: counts.positions },
    { id: "applicants", label: "Applicants", Icon: I.Users, count: counts.applicants, childOf: "positions" },
    { id: "screening", label: "Screening", Icon: I.Bot, count: counts.screening },
    { id: "shortlist", label: "Shortlist", Icon: I.Pin, count: counts.shortlist },
    { id: "interviews", label: "Interviews", Icon: I.Calendar, count: counts.interviews, childOf: "positions" },
    { id: "offers", label: "Offers", Icon: I.Mail, count: counts.offers, childOf: "positions" },
    { id: "talent", label: "Talent Pool", Icon: I.Pipeline },
    { id: "reports", label: "Reports", Icon: I.Activity },
  ];

  return (
    <aside className="sidebar">
      <div className="brand">
        <img className="brand-mark" src="/imgs/heya-h-mark.svg" alt="" />
        <div className="brand-text">
          <div className="brand-name">HEYA</div>
          <div className="brand-sub">Talent Solutions</div>
        </div>
      </div>

      <div className="nav-section">Workspace</div>
      {items.map((it) => (
        <div key={it.id} className={"nav-item" + (view === it.id ? " active" : "") + (it.childOf ? " nav-item-child" : "")} onClick={() => setView(it.id)}>
          <it.Icon className="nav-icon" />
          <span>{it.label}</span>
          {it.count != null && <span className="count">{it.count}</span>}
        </div>
      ))}

      <div className="sidebar-foot">
        <div className={"nav-item" + (view === "settings" ? " active" : "")} onClick={() => setView("settings")}>
          <I.Settings className="nav-icon" />
          <span>Accounts</span>
        </div>
      </div>
    </aside>
  );
}

window.Sidebar = Sidebar;
