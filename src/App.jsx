import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Hash, Send, Plus, X, Trash2, Users, Clock, MapPin, ChevronDown,
  LayoutDashboard, BookOpen, ClipboardCheck, GraduationCap, CalendarDays,
  ListTodo, LogOut, AlertCircle, Check, MessageSquare, Settings, Pencil, Save, UserPlus, Download
} from "lucide-react";
import { supabase } from "./lib/supabaseClient";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_FULL = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };
const DEPARTMENTS = ["Information Technology", "Computer Engineering", "Mechanical Engineering", "Civil Engineering", "Electronics & Telecommunication Engineering", "General Science"];
const YEARS = ["First Year", "Second Year", "Third Year", "Final Year"];
const ATT_STATES = ["unmarked", "present", "absent", "late"];
const ATT_COLOR = { unmarked: "#8A8599", present: "#3D8F6F", absent: "#C0564F", late: "#D4993A" };
const ATT_LABEL = { unmarked: "—", present: "Present", absent: "Absent", late: "Late" };

function uid() { return Math.random().toString(36).slice(2, 10); }
function todayISO() { return new Date().toISOString().slice(0, 10); }
function todayDayAbbr() { const idx = new Date().getDay(); return ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][idx]; }
function slug(s) { return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""); }
function initials(name) { return (name || "?").trim().split(/\s+/).map(p => p[0]).slice(0, 2).join("").toUpperCase(); }
function timeAgo(ts) {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(ts).toLocaleDateString();
}
function fmtClock(ts) { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
function dmKey(a, b) { return `dm:${[a, b].sort().join("|")}`; }

const emptyTeacherData = () => ({ classes: [], tasks: [] });

export default function NSPHub() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null); // { id, name, department }
  const [data, setData] = useState(emptyTeacherData());
  const [channels, setChannels] = useState([]);
  const [profiles, setProfiles] = useState([]); // all teachers, for DM list + author names
  const [view, setView] = useState({ type: "channel", id: "general" });
  const [messages, setMessages] = useState({});
  const [lastOpened, setLastOpened] = useState({});
  const [saveError, setSaveError] = useState("");
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);

  // ---- auth bootstrap ----
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) loadWorkspace(session);
      else setBooting(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (session) loadWorkspace(session);
      else { setProfile(null); setData(emptyTeacherData()); setBooting(false); }
    });
    return () => sub.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadWorkspace(session) {
    const userId = session.user.id;

    let { data: prof } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
    // profile is created by a DB trigger on sign-up; if it's not there yet (rare timing), retry once.
    if (!prof) {
      await new Promise((r) => setTimeout(r, 700));
      const retry = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
      prof = retry.data;
    }
    setProfile(prof);

    const { data: row } = await supabase.from("teacher_data").select("data").eq("user_id", userId).maybeSingle();
    setData(row?.data || emptyTeacherData());
    if (!row) await supabase.from("teacher_data").upsert({ user_id: userId, data: emptyTeacherData() });

    let { data: chans } = await supabase.from("channels").select("*").order("created_at", { ascending: true });
    chans = chans || [];
    if (prof) {
      const deptId = `dept-${slug(prof.department)}`;
      if (!chans.find((c) => c.id === deptId)) {
        await supabase.from("channels").insert({ id: deptId, name: deptId, topic: `${prof.department} department channel.` });
        chans = [...chans, { id: deptId, name: deptId, topic: `${prof.department} department channel.` }];
      }
    }
    setChannels(chans);

    const { data: allProfiles } = await supabase.from("profiles").select("*").order("name", { ascending: true });
    setProfiles(allProfiles || []);

    setBooting(false);
  }

  function nameFor(userId) {
    if (profile && userId === profile.id) return profile.name;
    return profiles.find((p) => p.id === userId)?.name || "Unknown";
  }

  function handleLogout() {
    supabase.auth.signOut();
    setView({ type: "channel", id: "general" });
  }

  const persist = useCallback(async (nextData) => {
    setData(nextData);
    if (!session) return;
    const { error } = await supabase.from("teacher_data").upsert({ user_id: session.user.id, data: nextData, updated_at: new Date().toISOString() });
    setSaveError(error ? "Couldn't save — try again in a moment." : "");
  }, [session]);

  // ---- messaging ----
  function channelKeyFor(v) {
    return v.type === "channel" ? `msgs:${v.id}` : dmKey(session.user.id, v.id);
  }

  const loadMessages = useCallback(async (v) => {
    const key = channelKeyFor(v);
    const { data: rows, error } = await supabase.from("messages").select("*").eq("channel_key", key).order("ts", { ascending: true });
    if (!error) setMessages((m) => ({ ...m, [key]: rows || [] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    if (!session || !profile) return;
    loadMessages(view);
    setLastOpened((lo) => ({ ...lo, [channelKeyFor(view)]: Date.now() }));

    const key = channelKeyFor(view);
    const sub = supabase
      .channel(`room:${key}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `channel_key=eq.${key}` }, (payload) => {
        setMessages((m) => {
          if (m[key] && m[key].find((x) => x.id === payload.new.id)) return m;
          return { ...m, [key]: [...(m[key] || []), payload.new] };
        });
      })
      .subscribe();

    return () => { supabase.removeChannel(sub); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, session, profile]);

  useEffect(() => {
    if (!session || !profile || channels.length === 0) return;
    const sub = supabase
      .channel("room:all")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
        const key = payload.new.channel_key;
        setMessages((m) => {
          if (m[key] && m[key].find((x) => x.id === payload.new.id)) return m;
          return { ...m, [key]: [...(m[key] || []), payload.new] };
        });
      })
      .subscribe();
    return () => { supabase.removeChannel(sub); };
  }, [session, profile, channels.length]);

  async function sendMessage(text) {
    if (!text.trim()) return;
    const key = channelKeyFor(view);
    const msg = { channel_key: key, author_id: session.user.id, text: text.trim(), ts: Date.now() };
    const { data: inserted, error } = await supabase.from("messages").insert(msg).select().single();
    if (error) { setSaveError("Message may not have sent — check your connection."); return; }
    setMessages((m) => ({ ...m, [key]: [...(m[key] || []), inserted] }));
  }

  async function createChannel(e) {
    e.preventDefault();
    const name = slug(newChannelName);
    if (!name) return;
    if (channels.find((c) => c.id === name)) { setView({ type: "channel", id: name }); setNewChannelOpen(false); setNewChannelName(""); return; }
    const { error } = await supabase.from("channels").insert({ id: name, name, topic: "" });
    if (!error) setChannels((c) => [...c, { id: name, name, topic: "" }]);
    setView({ type: "channel", id: name });
    setNewChannelOpen(false);
    setNewChannelName("");
  }

  async function updateProfile(nextName, nextDept) {
    const { error } = await supabase.from("profiles").update({ name: nextName, department: nextDept }).eq("id", profile.id);
    if (!error) setProfile((p) => ({ ...p, name: nextName, department: nextDept }));
    return error;
  }

  async function updateChannel(id, fields) {
    const { error } = await supabase.from("channels").update(fields).eq("id", id);
    if (!error) setChannels((cs) => cs.map((c) => c.id === id ? { ...c, ...fields } : c));
    return error;
  }

  async function deleteChannel(id) {
    await supabase.from("messages").delete().eq("channel_key", `msgs:${id}`);
    const { error } = await supabase.from("channels").delete().eq("id", id);
    if (!error) {
      setChannels((cs) => cs.filter((c) => c.id !== id));
      if (view.type === "channel" && view.id === id) setView({ type: "channel", id: "general" });
    }
    return error;
  }

  async function toggleAdmin(userId, nextValue) {
    const { error } = await supabase.from("profiles").update({ is_admin: nextValue }).eq("id", userId);
    if (!error) setProfiles((ps) => ps.map((p) => p.id === userId ? { ...p, is_admin: nextValue } : p));
    return error;
  }

  if (booting) {
    return (<div className="sl-app sl-boot"><SLStyles /><div className="sl-boot-text">Opening the workspace…</div></div>);
  }

  if (!session || !profile) {
    return <AuthScreen booting={booting} />;
  }

  const otherPeople = profiles.filter((p) => p.id !== profile.id);

  return (
    <div className="sl-app">
      <SLStyles />
      <Sidebar
        profile={profile} channels={channels} directory={otherPeople} view={view} setView={setView}
        onLogout={handleLogout} lastOpened={lastOpened} messages={messages} channelKeyFor={channelKeyFor}
        newChannelOpen={newChannelOpen} setNewChannelOpen={setNewChannelOpen}
        newChannelName={newChannelName} setNewChannelName={setNewChannelName} createChannel={createChannel}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <main className="sl-main">
        {saveError && <div className="sl-error-bar"><AlertCircle size={14} /> {saveError}</div>}
        {view.type === "tool" ? (
          <ToolPanel toolId={view.id} profile={profile} data={data} persist={persist} setView={setView} />
        ) : (
          <ChatPanel view={view} channels={channels} profile={profile} nameFor={nameFor} list={messages[channelKeyFor(view)] || []} onSend={sendMessage} />
        )}
      </main>
      {settingsOpen && (
        <SettingsModal
          profile={profile} channels={channels} allProfiles={profiles}
          onClose={() => setSettingsOpen(false)}
          onUpdateProfile={updateProfile}
          onUpdateChannel={updateChannel}
          onDeleteChannel={deleteChannel}
          onSignOut={handleLogout}
          onToggleAdmin={toggleAdmin}
        />
      )}
    </div>
  );
}

function AuthScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resetSent, setResetSent] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(""); setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) setError(error.message);
    setBusy(false);
  }

  async function sendReset() {
    if (!email.trim()) { setError("Enter your email above first, then click \"Forgot password\"."); return; }
    setError(""); setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
    setBusy(false);
    if (error) setError(error.message);
    else setResetSent(true);
  }

  return (
    <div className="sl-app sl-login-wrap">
      <SLStyles />
      <div className="sl-login-card">
        <div className="sl-login-mark"><Hash size={20} /></div>
        <h1 className="sl-login-title">NSP Hub</h1>
        <p className="sl-login-sub">Chat with colleagues across the college, plus your classes, attendance, grades and tasks in one place.</p>

        <form onSubmit={submit} className="sl-login-form">
          <label className="sl-field"><span>College email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourcollege.edu" required />
          </label>
          <label className="sl-field"><span>Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" minLength={6} required />
          </label>
          {error && <div className="sl-auth-error"><AlertCircle size={13} /> {error}</div>}
          {resetSent && <div className="sl-auth-success"><Check size={13} /> Check your email for a password reset link.</div>}
          <button type="submit" className="sl-btn sl-btn-primary" disabled={busy}>
            {busy ? "Please wait…" : "Sign in"}
          </button>
          <button type="button" className="sl-forgot-link" onClick={sendReset} disabled={busy}>Forgot password?</button>

        </form>
        <p className="sl-login-note">Accounts are created by your admin — if you don't have login details yet, contact them.</p>
      </div>
    </div>
  );
}

function Sidebar({ profile, channels, directory, view, setView, onLogout, lastOpened, messages, channelKeyFor, newChannelOpen, setNewChannelOpen, newChannelName, setNewChannelName, createChannel, onOpenSettings }) {
  const tools = [
    { id: "overview", label: "Home", icon: LayoutDashboard },
    { id: "classes", label: "Classes", icon: BookOpen },
    { id: "attendance", label: "Attendance", icon: ClipboardCheck },
    { id: "evaluation", label: "Evaluation", icon: GraduationCap },
    { id: "schedule", label: "Schedule", icon: CalendarDays },
    { id: "tasks", label: "Tasks", icon: ListTodo },
  ];

  function isUnread(key) {
    const list = messages[key];
    if (!list || list.length === 0) return false;
    const last = list[list.length - 1].ts;
    const opened = lastOpened[key] || 0;
    return last > opened;
  }

  return (
    <nav className="sl-sidebar">
      <div className="sl-workspace-head">
        <div className="sl-workspace-row">
          <div className="sl-workspace-name"><Hash size={16} /> NSP Hub</div>
          <button className="sl-gear-btn" onClick={onOpenSettings} aria-label="Settings"><Settings size={15} /></button>
        </div>
        <div className="sl-user-chip">
          <span className="sl-avatar">{initials(profile.name)}</span>
          <div>
            <div className="sl-user-name">{profile.name}</div>
            <div className="sl-user-dept">{profile.department}</div>
          </div>
        </div>
      </div>

      <div className="sl-scroll">
        <div className="sl-sidebar-section">
          {tools.map((t) => {
            const Icon = t.icon;
            const active = view.type === "tool" && view.id === t.id;
            return (
              <button key={t.id} className={`sl-item ${active ? "sl-item-active" : ""}`} onClick={() => setView({ type: "tool", id: t.id })}>
                <Icon size={15} /> <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="sl-sidebar-section">
          <div className="sl-section-label">
            <span>Channels</span>
            {profile.is_admin && <button className="sl-add-btn" onClick={() => setNewChannelOpen((o) => !o)}><Plus size={13} /></button>}
          </div>
          {newChannelOpen && (
            <form className="sl-new-channel" onSubmit={createChannel}>
              <input autoFocus placeholder="new-channel-name" value={newChannelName} onChange={(e) => setNewChannelName(e.target.value)} />
              <button type="submit" className="sl-btn sl-btn-mini">Add</button>
            </form>
          )}
          {channels.map((c) => {
            const active = view.type === "channel" && view.id === c.id;
            const unread = isUnread(`msgs:${c.id}`);
            return (
              <button key={c.id} className={`sl-item ${active ? "sl-item-active" : ""} ${unread && !active ? "sl-item-unread" : ""}`} onClick={() => setView({ type: "channel", id: c.id })}>
                <Hash size={15} /> <span>{c.name}</span>
                {unread && !active && <span className="sl-dot" />}
              </button>
            );
          })}
        </div>

        <div className="sl-sidebar-section">
          <div className="sl-section-label"><span>Direct messages</span></div>
          {directory.length === 0 && <div className="sl-empty-mini">No other teachers have joined yet.</div>}
          {directory.map((d) => {
            const active = view.type === "dm" && view.id === d.id;
            const unread = isUnread(channelKeyFor({ type: "dm", id: d.id }));
            return (
              <button key={d.id} className={`sl-item ${active ? "sl-item-active" : ""} ${unread && !active ? "sl-item-unread" : ""}`} onClick={() => setView({ type: "dm", id: d.id })}>
                <span className="sl-avatar sl-avatar-tiny">{initials(d.name)}</span> <span>{d.name}</span>
                {unread && !active && <span className="sl-dot" />}
              </button>
            );
          })}
        </div>
      </div>

      <button className="sl-logout" onClick={onLogout}><LogOut size={13} /> Sign out</button>
    </nav>
  );
}

function SettingsModal({ profile, channels, allProfiles, onClose, onUpdateProfile, onUpdateChannel, onDeleteChannel, onSignOut, onToggleAdmin }) {
  const [tab, setTab] = useState("profile");
  const [name, setName] = useState(profile.name);
  const [department, setDepartment] = useState(profile.department);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState({}); // { [channelId]: { name, topic } }
  const [confirmDelete, setConfirmDelete] = useState(null);

  async function saveProfile(e) {
    e.preventDefault();
    setBusy(true);
    await onUpdateProfile(name.trim(), department);
    setBusy(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  function editFor(c) { return edits[c.id] || { name: c.name, topic: c.topic || "" }; }
  function setEdit(id, field, value) { setEdits((e) => ({ ...e, [id]: { ...editFor(channels.find((c) => c.id === id)), ...e[id], [field]: value } })); }

  async function saveChannel(c) {
    const e = editFor(c);
    const nextName = slug(e.name) || c.name;
    await onUpdateChannel(c.id, { name: nextName, topic: e.topic });
    setEdits((prev) => { const next = { ...prev }; delete next[c.id]; return next; });
  }

  return (
    <div className="sl-modal-overlay" onClick={onClose}>
      <div className="sl-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sl-modal-head">
          <h2>Settings</h2>
          <button className="sl-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="sl-modal-tabs">
          <button className={`sl-modal-tab ${tab === "profile" ? "sl-modal-tab-active" : ""}`} onClick={() => setTab("profile")}>Profile</button>
          {profile.is_admin && <button className={`sl-modal-tab ${tab === "channels" ? "sl-modal-tab-active" : ""}`} onClick={() => setTab("channels")}>Channels</button>}
          {profile.is_admin && <button className={`sl-modal-tab ${tab === "members" ? "sl-modal-tab-active" : ""}`} onClick={() => setTab("members")}>Members</button>}
          {profile.is_admin && <button className={`sl-modal-tab ${tab === "import" ? "sl-modal-tab-active" : ""}`} onClick={() => setTab("import")}>Import</button>}
        </div>

        <div className="sl-modal-body">
          {tab === "profile" && (
            <form onSubmit={saveProfile} className="sl-settings-form">
              <label className="sl-field"><span>Display name</span><input value={name} onChange={(ev) => setName(ev.target.value)} required /></label>
              <label className="sl-field"><span>Department</span>
                <select value={department} onChange={(ev) => setDepartment(ev.target.value)}>
                  {DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </label>
              <div className="sl-settings-row">
                <button type="submit" className="sl-btn sl-btn-primary" disabled={busy} style={{ width: "auto" }}>
                  <Save size={14} /> {busy ? "Saving…" : saved ? "Saved" : "Save changes"}
                </button>
                <button type="button" className="sl-btn sl-btn-danger" onClick={onSignOut}><LogOut size={14} /> Sign out</button>
              </div>
            </form>
          )}

          {tab === "channels" && (
            <div className="sl-channel-settings-list">
              {channels.map((c) => {
                const e = editFor(c);
                const dirty = edits[c.id] !== undefined;
                return (
                  <div className="sl-channel-settings-row" key={c.id}>
                    <div className="sl-channel-settings-fields">
                      <div className="sl-channel-name-edit">
                        <Hash size={14} />
                        <input value={e.name} onChange={(ev) => setEdit(c.id, "name", ev.target.value)} />
                      </div>
                      <input className="sl-channel-topic-edit" placeholder="Topic" value={e.topic} onChange={(ev) => setEdit(c.id, "topic", ev.target.value)} />
                    </div>
                    <div className="sl-channel-settings-actions">
                      {dirty && <button className="sl-icon-btn sl-icon-btn-accent" onClick={() => saveChannel(c)} aria-label="Save channel"><Save size={15} /></button>}
                      {confirmDelete === c.id ? (
                        <>
                          <button className="sl-btn sl-btn-danger sl-btn-mini" onClick={() => onDeleteChannel(c.id)}>Confirm delete</button>
                          <button className="sl-btn sl-btn-mini" onClick={() => setConfirmDelete(null)}>Cancel</button>
                        </>
                      ) : (
                        <button className="sl-icon-btn" onClick={() => setConfirmDelete(c.id)} aria-label="Delete channel"><Trash2 size={15} /></button>
                      )}
                    </div>
                  </div>
                );
              })}
              {channels.length === 0 && <div className="fr-empty">No channels yet.</div>}
            </div>
          )}

          {tab === "members" && (
            <div className="sl-channel-settings-list">
              {allProfiles.map((p) => (
                <div className="sl-member-row" key={p.id}>
                  <span className="sl-avatar">{initials(p.name)}</span>
                  <div className="sl-member-info">
                    <div className="sl-member-name">{p.name} {p.id === profile.id && <span className="sl-member-you">(you)</span>}</div>
                    <div className="sl-member-dept">{p.department}</div>
                  </div>
                  <button
                    className={`sl-btn sl-btn-mini ${p.is_admin ? "sl-btn-admin-active" : ""}`}
                    onClick={() => onToggleAdmin(p.id, !p.is_admin)}
                  >
                    {p.is_admin ? "Admin" : "Make admin"}
                  </button>
                </div>
              ))}
              {allProfiles.length === 0 && <div className="fr-empty">No one else has joined yet.</div>}
            </div>
          )}

          {tab === "import" && <ImportTab />}
        </div>
      </div>
    </div>
  );
}

function parseTeacherCsv(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^name\s*,\s*email/i.test(line)) // skip a header row if present
    .map((line) => {
      const [name = "", email = "", department = ""] = line.split(",").map((s) => s.trim());
      return { name, email, department };
    })
    .filter((row) => row.email);
}

function ImportTab() {
  const [csvText, setCsvText] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");

  const rows = parseTeacherCsv(csvText);

  async function submit() {
    setBusy(true);
    setError("");
    setResults(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const { data, error: fnError } = await supabase.functions.invoke("bulk-invite-teachers", {
        body: { teachers: rows },
      });
      if (fnError) throw fnError;
      if (data?.error) throw new Error(data.error);
      setResults(data.results || []);
    } catch (e) {
      setError(e.message || "Something went wrong calling the import function.");
    }
    setBusy(false);
  }

  function downloadResultsCsv() {
    const header = "name,email,department,password,status\n";
    const lines = (results || []).map((r) =>
      [r.name || "", r.email, r.department || "", r.ok ? r.password : "", r.ok ? "created" : `failed: ${r.error}`]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(",")
    );
    const blob = new Blob([header + lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "campus-hub-new-accounts.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <p className="sl-import-hint">
        Paste one teacher per line as <code>name, email, department</code>. Department is optional —
        leave it blank to use "General Science". This creates real accounts instantly with a temporary
        password (no confirmation email is sent, so it won't hit any email rate limit) — you'll need to
        share each password with that teacher yourself, and they should change it after signing in.
      </p>
      <textarea
        className="sl-import-textarea"
        rows={6}
        placeholder={"Dr. Arjun Rao, arjun.rao@gmail.com, Computer Engineering\nPriya Shah, priya.shah@gmail.com, Civil Engineering"}
        value={csvText}
        onChange={(e) => setCsvText(e.target.value)}
      />
      <div className="sl-import-row">
        <span className="sl-import-count">{rows.length} teacher{rows.length === 1 ? "" : "s"} ready</span>
        <button className="sl-btn sl-btn-primary" style={{ width: "auto" }} disabled={busy || rows.length === 0} onClick={submit}>
          <UserPlus size={14} /> {busy ? "Creating…" : `Create ${rows.length || ""} account${rows.length === 1 ? "" : "s"}`}
        </button>
      </div>
      {error && <div className="sl-auth-error" style={{ marginTop: 10 }}><AlertCircle size={13} /> {error}</div>}

      {results && (
        <div className="sl-import-results">
          <div className="sl-import-results-head">
            <span>{results.filter((r) => r.ok).length} of {results.length} created</span>
            <button className="sl-btn sl-btn-ghost sl-btn-mini" onClick={downloadResultsCsv}><Download size={13} /> Download credentials CSV</button>
          </div>
          {results.map((r, i) => (
            <div className={`sl-import-result-row ${r.ok ? "" : "sl-import-result-fail"}`} key={i}>
              <span className="sl-import-result-email">{r.email}</span>
              {r.ok ? (
                <span className="sl-import-result-pass">temp password: <code>{r.password}</code></span>
              ) : (
                <span className="sl-import-result-error">{r.error}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ChatPanel({ view, channels, profile, nameFor, list, onSend }) {
  const [text, setText] = useState("");
  const scrollRef = useRef(null);
  const channel = view.type === "channel" ? channels.find((c) => c.id === view.id) : null;
  const dmName = view.type === "dm" ? nameFor(view.id) : null;

  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [list]);

  function submit(e) { e.preventDefault(); if (!text.trim()) return; onSend(text); setText(""); }

  const title = view.type === "channel" ? `# ${view.id}` : dmName;
  const subtitle = view.type === "channel" ? (channel?.topic || "") : "Direct message · visible to both of you";

  return (
    <div className="sl-chat">
      <div className="sl-chat-head">
        <div className="sl-chat-title">{view.type === "channel" ? <Hash size={17} /> : <MessageSquare size={16} />} {title}</div>
        {subtitle && <div className="sl-chat-sub">{subtitle}</div>}
      </div>
      <div className="sl-chat-scroll" ref={scrollRef}>
        {list.length === 0 && <div className="sl-empty">No messages yet — say hello to start the conversation.</div>}
        {list.map((m, i) => {
          const prev = list[i - 1];
          const grouped = prev && prev.author_id === m.author_id && (m.ts - prev.ts) < 5 * 60000;
          const authorName = nameFor(m.author_id);
          return (
            <div className={`sl-msg ${grouped ? "sl-msg-grouped" : ""}`} key={m.id}>
              {!grouped && <span className="sl-avatar">{initials(authorName)}</span>}
              {grouped && <span className="sl-msg-time-gutter">{fmtClock(m.ts)}</span>}
              <div className="sl-msg-body">
                {!grouped && <div className="sl-msg-head"><span className="sl-msg-author">{authorName}</span><span className="sl-msg-time">{timeAgo(m.ts)}</span></div>}
                <div className="sl-msg-text">{m.text}</div>
              </div>
            </div>
          );
        })}
      </div>
      <form className="sl-composer" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={view.type === "channel" ? `Message #${view.id}` : `Message ${dmName}`} />
        <button type="submit" className="sl-send-btn" aria-label="Send"><Send size={16} /></button>
      </form>
    </div>
  );
}

function ToolPanel({ toolId, profile, data, persist, setView }) {
  return (
    <div className="sl-tool-wrap">
      <div className="sl-tool-scroll">
        {toolId === "overview" && <Overview profile={profile} data={data} setView={setView} />}
        {toolId === "classes" && <ClassesView data={data} persist={persist} />}
        {toolId === "attendance" && <AttendanceView data={data} persist={persist} />}
        {toolId === "evaluation" && <EvaluationView data={data} persist={persist} />}
        {toolId === "schedule" && <ScheduleView data={data} />}
        {toolId === "tasks" && <TasksView data={data} persist={persist} />}
      </div>
    </div>
  );
}

function SectionHead({ eyebrow, title }) {
  return (<div className="fr-section-head"><div>{eyebrow && <div className="fr-eyebrow">{eyebrow}</div>}<h2>{title}</h2></div></div>);
}

function Overview({ profile, data, setView }) {
  const today = todayDayAbbr();
  const todaysClasses = data.classes.filter((c) => c.days.includes(today)).sort((a, b) => a.time.localeCompare(b.time));
  const pendingTasks = data.tasks.filter((t) => !t.done).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")).slice(0, 5);
  const totalStudents = data.classes.reduce((sum, c) => sum + c.students.length, 0);

  return (
    <div>
      <SectionHead eyebrow={DAY_FULL[today] || "Today"} title={`Good day, ${profile.name.split(" ")[0]}`} />
      <div className="fr-stat-row">
        <div className="fr-stat-card"><div className="fr-stat-num">{data.classes.length}</div><div className="fr-stat-label">Classes</div></div>
        <div className="fr-stat-card"><div className="fr-stat-num">{totalStudents}</div><div className="fr-stat-label">Students</div></div>
        <div className="fr-stat-card"><div className="fr-stat-num">{pendingTasks.length}</div><div className="fr-stat-label">Open tasks</div></div>
      </div>
      <div className="fr-columns fr-columns-2">
        <div className="fr-col">
          <h3 className="fr-subhead">On today's docket</h3>
          {todaysClasses.length === 0 && <div className="fr-empty">No classes on the books for today.</div>}
          <div className="fr-list">
            {todaysClasses.map((c) => (
              <div className="fr-row" key={c.id}>
                <div className="fr-row-time"><Clock size={13} /> {c.time}</div>
                <div className="fr-row-main">
                  <div className="fr-row-title">{c.name} <span className="fr-tag">{c.code}</span>{c.year && <span className="fr-tag">{c.year}</span>}</div>
                  <div className="fr-row-sub"><MapPin size={12} /> {c.room || "Room TBD"} · {c.students.length} students</div>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="fr-col">
          <h3 className="fr-subhead">Tasks awaiting you</h3>
          {pendingTasks.length === 0 && <div className="fr-empty">Nothing outstanding.</div>}
          <div className="fr-list">
            {pendingTasks.map((t) => (
              <div className="fr-row" key={t.id}>
                <div className="fr-row-main"><div className="fr-row-title">{t.text}</div>{t.due && <div className="fr-row-sub">Due {t.due}</div>}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="sl-overview-hint">Looking for department notices? Head to the <button className="sl-inline-link" onClick={() => setView({ type: "channel", id: "announcements" })}>#announcements</button> channel.</p>
    </div>
  );
}

function ClassesView({ data, persist }) {
  const [form, setForm] = useState({ name: "", code: "", year: YEARS[0], room: "", time: "09:00", days: [] });
  const [studentDraft, setStudentDraft] = useState({});
  const [expanded, setExpanded] = useState(null);
  const [bulkOpen, setBulkOpen] = useState({});
  const [bulkText, setBulkText] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(null);

  function toggleDay(d) { setForm((f) => ({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] })); }
  function toggleEditDay(d) { setEditForm((f) => ({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] })); }

  function startEdit(c) {
    setEditingId(c.id);
    setEditForm({ name: c.name, code: c.code === "—" ? "" : c.code, year: c.year || YEARS[0], room: c.room || "", time: c.time, days: c.days });
    setExpanded(c.id);
  }
  function cancelEdit() { setEditingId(null); setEditForm(null); }
  function saveEdit(classId) {
    if (!editForm.name.trim() || editForm.days.length === 0) return;
    const nextClasses = data.classes.map((c) => c.id === classId ? {
      ...c,
      name: editForm.name.trim(),
      code: editForm.code.trim() || "—",
      year: editForm.year,
      room: editForm.room.trim(),
      time: editForm.time,
      days: editForm.days,
    } : c);
    persist({ ...data, classes: nextClasses });
    cancelEdit();
  }

  function addClass(e) {
    e.preventDefault();
    if (!form.name.trim() || form.days.length === 0) return;
    const newClass = { id: uid(), name: form.name.trim(), code: form.code.trim() || "—", year: form.year, room: form.room.trim(), time: form.time, days: form.days, students: [], attendance: {}, assignments: [] };
    persist({ ...data, classes: [...data.classes, newClass] });
    setForm({ name: "", code: "", year: YEARS[0], room: "", time: "09:00", days: [] });
  }
  function removeClass(id) { persist({ ...data, classes: data.classes.filter((c) => c.id !== id) }); }
  function addStudent(classId) {
    const nameVal = (studentDraft[classId] || "").trim();
    if (!nameVal) return;
    const nextClasses = data.classes.map((c) => c.id === classId ? { ...c, students: [...c.students, { id: uid(), name: nameVal }] } : c);
    persist({ ...data, classes: nextClasses });
    setStudentDraft((d) => ({ ...d, [classId]: "" }));
  }
  function removeStudent(classId, studentId) {
    const nextClasses = data.classes.map((c) => c.id === classId ? { ...c, students: c.students.filter((s) => s.id !== studentId) } : c);
    persist({ ...data, classes: nextClasses });
  }
  function bulkNames(classId) {
    return (bulkText[classId] || "")
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  function addBulkStudents(classId) {
    const names = bulkNames(classId);
    if (names.length === 0) return;
    const cls = data.classes.find((c) => c.id === classId);
    const existing = new Set(cls.students.map((s) => s.name.toLowerCase()));
    const newOnes = names.filter((n) => !existing.has(n.toLowerCase())).map((n) => ({ id: uid(), name: n }));
    const nextClasses = data.classes.map((c) => c.id === classId ? { ...c, students: [...c.students, ...newOnes] } : c);
    persist({ ...data, classes: nextClasses });
    setBulkText((t) => ({ ...t, [classId]: "" }));
    setBulkOpen((o) => ({ ...o, [classId]: false }));
  }


  return (
    <div>
      <SectionHead eyebrow="Roster" title="Classes" />
      <form className="fr-card fr-form-grid" onSubmit={addClass}>
        <label className="fr-field"><span>Class name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Intro to Algorithms" /></label>
        <label className="fr-field"><span>Code</span><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="CS201" /></label>
        <label className="fr-field"><span>Year</span>
          <select value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })}>
            {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <label className="fr-field"><span>Room</span><input value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} placeholder="Block B, 214" /></label>
        <label className="fr-field"><span>Time</span><input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></label>
        <div className="fr-field fr-field-days">
          <span>Meets on</span>
          <div className="fr-day-picker">{DAYS.map((d) => (<button type="button" key={d} className={`fr-day-pill ${form.days.includes(d) ? "fr-day-pill-active" : ""}`} onClick={() => toggleDay(d)}>{d}</button>))}</div>
        </div>
        <button type="submit" className="fr-btn fr-btn-primary fr-form-submit"><Plus size={15} /> Add class</button>
      </form>
      <div className="fr-list" style={{ marginTop: 20 }}>
        {data.classes.length === 0 && <div className="fr-empty">No classes recorded yet.</div>}
        {data.classes.map((c) => (
          <div className="fr-card" key={c.id}>
            {editingId === c.id ? (
              <div className="fr-edit-form">
                <div className="fr-form-grid">
                  <label className="fr-field"><span>Class name</span><input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></label>
                  <label className="fr-field"><span>Code</span><input value={editForm.code} onChange={(e) => setEditForm({ ...editForm, code: e.target.value })} /></label>
                  <label className="fr-field"><span>Year</span>
                    <select value={editForm.year} onChange={(e) => setEditForm({ ...editForm, year: e.target.value })}>
                      {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </label>
                  <label className="fr-field"><span>Room</span><input value={editForm.room} onChange={(e) => setEditForm({ ...editForm, room: e.target.value })} /></label>
                  <label className="fr-field"><span>Time</span><input type="time" value={editForm.time} onChange={(e) => setEditForm({ ...editForm, time: e.target.value })} /></label>
                  <div className="fr-field fr-field-days">
                    <span>Meets on</span>
                    <div className="fr-day-picker">{DAYS.map((d) => (<button type="button" key={d} className={`fr-day-pill ${editForm.days.includes(d) ? "fr-day-pill-active" : ""}`} onClick={() => toggleEditDay(d)}>{d}</button>))}</div>
                  </div>
                </div>
                <div className="fr-edit-actions">
                  <button className="fr-btn fr-btn-primary" onClick={() => saveEdit(c.id)}><Save size={14} /> Save changes</button>
                  <button className="fr-btn fr-btn-ghost" onClick={cancelEdit}><X size={14} /> Cancel</button>
                </div>
              </div>
            ) : (
            <div className="fr-class-head" onClick={() => setExpanded(expanded === c.id ? null : c.id)}>
              <div>
                <div className="fr-row-title">{c.name} <span className="fr-tag">{c.code}</span>{c.year && <span className="fr-tag">{c.year}</span>}</div>
                <div className="fr-row-sub"><Clock size={12} /> {c.time} · {c.days.join(", ")} {c.room && <>· <MapPin size={12} style={{ marginLeft: 4 }} /> {c.room}</>}</div>
              </div>
              <div className="fr-class-head-right">
                <span className="fr-tag"><Users size={12} /> {c.students.length}</span>
                <button className="fr-icon-btn" onClick={(e) => { e.stopPropagation(); startEdit(c); }}><Pencil size={14} /></button>
                <button className="fr-icon-btn" onClick={(e) => { e.stopPropagation(); removeClass(c.id); }}><Trash2 size={14} /></button>
                <ChevronDown size={16} className={`fr-chevron ${expanded === c.id ? "fr-chevron-open" : ""}`} />
              </div>
            </div>
            )}
            {expanded === c.id && editingId !== c.id && (
              <div className="fr-class-body">
                <div className="fr-student-add">
                  <input placeholder="Add a student by name" value={studentDraft[c.id] || ""} onChange={(e) => setStudentDraft((d) => ({ ...d, [c.id]: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && addStudent(c.id)} />
                  <button className="fr-btn fr-btn-ghost" onClick={() => addStudent(c.id)}><Plus size={14} /> Add</button>
                  <button className="fr-btn fr-btn-ghost" onClick={() => setBulkOpen((o) => ({ ...o, [c.id]: !o[c.id] }))}><UserPlus size={14} /> Bulk add</button>
                </div>
                {bulkOpen[c.id] && (
                  <div className="fr-bulk-add">
                    <textarea
                      rows={4}
                      placeholder={"Paste names, one per line (or comma-separated):\nAditi Verma\nRohan Mehta\nSana Khan"}
                      value={bulkText[c.id] || ""}
                      onChange={(e) => setBulkText((t) => ({ ...t, [c.id]: e.target.value }))}
                    />
                    <div className="fr-bulk-add-row">
                      <span className="fr-hint" style={{ margin: 0 }}>{bulkNames(c.id).length} name{bulkNames(c.id).length === 1 ? "" : "s"} found</span>
                      <button className="fr-btn fr-btn-primary" disabled={bulkNames(c.id).length === 0} onClick={() => addBulkStudents(c.id)}>
                        <Plus size={14} /> Add {bulkNames(c.id).length || ""} student{bulkNames(c.id).length === 1 ? "" : "s"}
                      </button>
                    </div>
                  </div>
                )}
                <div className="fr-student-grid">
                  {c.students.map((s) => (<div className="fr-student-chip" key={s.id}>{s.name}<button onClick={() => removeStudent(c.id, s.id)}><X size={12} /></button></div>))}
                  {c.students.length === 0 && <div className="fr-empty">No students added yet.</div>}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function AttendanceView({ data, persist }) {
  const [classId, setClassId] = useState(data.classes[0]?.id || "");
  const [date, setDate] = useState(todayISO());
  useEffect(() => { if (!classId && data.classes.length) setClassId(data.classes[0].id); }, [data.classes, classId]);
  const cls = data.classes.find((c) => c.id === classId);

  function cycleStatus(studentId) {
    if (!cls) return;
    const dayRecord = { ...(cls.attendance[date] || {}) };
    const current = dayRecord[studentId] || "unmarked";
    const next = ATT_STATES[(ATT_STATES.indexOf(current) + 1) % ATT_STATES.length];
    dayRecord[studentId] = next;
    const nextClasses = data.classes.map((c) => c.id === classId ? { ...c, attendance: { ...c.attendance, [date]: dayRecord } } : c);
    persist({ ...data, classes: nextClasses });
  }

  if (data.classes.length === 0) return (<div><SectionHead eyebrow="Roll call" title="Attendance" /><div className="fr-empty">Add a class first, then come back to take attendance.</div></div>);

  const dayRecord = cls ? (cls.attendance[date] || {}) : {};
  const counts = { present: 0, absent: 0, late: 0, unmarked: 0 };
  cls?.students.forEach((s) => { counts[dayRecord[s.id] || "unmarked"]++; });

  return (
    <div>
      <SectionHead eyebrow="Roll call" title="Attendance" />
      <div className="fr-toolbar">
        <label className="fr-field fr-field-inline"><span>Class</span><select value={classId} onChange={(e) => setClassId(e.target.value)}>{data.classes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code}){c.year ? ` · ${c.year}` : ""}</option>)}</select></label>
        <label className="fr-field fr-field-inline"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <div className="fr-attendance-summary">{ATT_STATES.filter((s) => s !== "unmarked").map((s) => (<span key={s} className="fr-att-count"><i style={{ background: ATT_COLOR[s] }} />{counts[s]} {ATT_LABEL[s]}</span>))}</div>
      </div>
      <div className="fr-card">
        {cls && cls.students.length === 0 && <div className="fr-empty">No students in this class yet — add them from Classes.</div>}
        <div className="fr-att-list">
          {cls?.students.map((s) => {
            const status = dayRecord[s.id] || "unmarked";
            return (<button key={s.id} className="fr-att-row" onClick={() => cycleStatus(s.id)}><span className="fr-att-dot" style={{ background: ATT_COLOR[status] }} /><span className="fr-att-name">{s.name}</span><span className="fr-att-status" style={{ color: ATT_COLOR[status] }}>{ATT_LABEL[status]}</span></button>);
          })}
        </div>
      </div>
      <p className="fr-hint">Tap a name to cycle through Present → Absent → Late → unmarked.</p>
    </div>
  );
}

const EVAL_PRESETS = ["Practice Test 1", "Practice Test 2", "Class Test 1", "Class Test 2", "Microproject", "Self Learning Assessment"];

function EvaluationView({ data, persist }) {
  const [classId, setClassId] = useState(data.classes[0]?.id || "");
  const [newAssignment, setNewAssignment] = useState({ name: "", maxScore: 100 });
  const [manualOpen, setManualOpen] = useState(false);
  useEffect(() => { if (!classId && data.classes.length) setClassId(data.classes[0].id); }, [data.classes, classId]);
  const cls = data.classes.find((c) => c.id === classId);

  function addAssignmentNamed(name, maxScore) {
    if (!name.trim() || !cls) return;
    if (cls.assignments.some((a) => a.name.toLowerCase() === name.trim().toLowerCase())) return;
    const a = { id: uid(), name: name.trim(), maxScore: Number(maxScore) || 100, scores: {} };
    const nextClasses = data.classes.map((c) => c.id === classId ? { ...c, assignments: [...c.assignments, a] } : c);
    persist({ ...data, classes: nextClasses });
  }
  function addAssignment(e) {
    e.preventDefault();
    addAssignmentNamed(newAssignment.name, newAssignment.maxScore);
    setNewAssignment({ name: "", maxScore: 100 });
    setManualOpen(false);
  }
  function removeAssignment(assignmentId) {
    const nextClasses = data.classes.map((c) => c.id === classId ? { ...c, assignments: c.assignments.filter((a) => a.id !== assignmentId) } : c);
    persist({ ...data, classes: nextClasses });
  }
  function setScore(assignmentId, studentId, value) {
    const nextClasses = data.classes.map((c) => {
      if (c.id !== classId) return c;
      const assignments = c.assignments.map((a) => a.id === assignmentId ? { ...a, scores: { ...a.scores, [studentId]: value === "" ? null : Number(value) } } : a);
      return { ...c, assignments };
    });
    persist({ ...data, classes: nextClasses });
  }

  if (data.classes.length === 0) return (<div><SectionHead eyebrow="Marks" title="Evaluation" /><div className="fr-empty">Add a class first to start recording evaluations.</div></div>);

  return (
    <div>
      <SectionHead eyebrow="Marks" title="Evaluation" />
      <label className="fr-field fr-field-inline" style={{ marginBottom: 16 }}><span>Class</span><select value={classId} onChange={(e) => setClassId(e.target.value)}>{data.classes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code}){c.year ? ` · ${c.year}` : ""}</option>)}</select></label>

      <div className="fr-preset-row">
        {EVAL_PRESETS.map((p) => {
          const already = cls?.assignments.some((a) => a.name.toLowerCase() === p.toLowerCase());
          return (
            <button key={p} type="button" className="fr-preset-chip" disabled={already} onClick={() => addAssignmentNamed(p, 100)}>
              <Plus size={12} /> {p}{already ? " ✓" : ""}
            </button>
          );
        })}
        <button type="button" className="fr-preset-chip fr-preset-chip-manual" onClick={() => setManualOpen((o) => !o)}>
          <Pencil size={12} /> Manual
        </button>
      </div>

      {manualOpen && (
        <form className="fr-toolbar" onSubmit={addAssignment}>
          <label className="fr-field fr-field-inline"><span>Assignment</span><input value={newAssignment.name} onChange={(e) => setNewAssignment({ ...newAssignment, name: e.target.value })} placeholder="Midterm essay" /></label>
          <label className="fr-field fr-field-inline"><span>Out of</span><input type="number" min="1" style={{ width: 80 }} value={newAssignment.maxScore} onChange={(e) => setNewAssignment({ ...newAssignment, maxScore: e.target.value })} /></label>
          <button type="submit" className="fr-btn fr-btn-primary"><Plus size={15} /> Add column</button>
        </form>
      )}

      {cls && cls.students.length === 0 && <div className="fr-empty">No students in this class yet.</div>}
      {cls && cls.students.length > 0 && cls.assignments.length === 0 && <div className="fr-empty">No evaluations yet — pick one above.</div>}
      {cls && cls.students.length > 0 && cls.assignments.length > 0 && (
        <div className="fr-table-wrap">
          <table className="fr-table">
            <thead><tr><th>Student</th>{cls.assignments.map((a) => (<th key={a.id}><div className="fr-th-assignment"><span>{a.name}<br /><small>/{a.maxScore}</small></span><button className="fr-icon-btn" onClick={() => removeAssignment(a.id)}><Trash2 size={12} /></button></div></th>))}<th>Average</th></tr></thead>
            <tbody>
              {cls.students.map((s) => {
                const pct = cls.assignments.reduce((acc, a) => { const v = a.scores[s.id]; if (v === null || v === undefined) return acc; acc.sum += v / a.maxScore; acc.n += 1; return acc; }, { sum: 0, n: 0 });
                const avg = pct.n ? Math.round((pct.sum / pct.n) * 1000) / 10 : null;
                return (<tr key={s.id}><td>{s.name}</td>{cls.assignments.map((a) => (<td key={a.id}><input className="fr-score-input" type="number" min="0" max={a.maxScore} value={a.scores[s.id] ?? ""} onChange={(e) => setScore(a.id, s.id, e.target.value)} /></td>))}<td className="fr-avg-cell">{avg === null ? "—" : `${avg}%`}</td></tr>);
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ScheduleView({ data }) {
  const byDay = useMemo(() => {
    const map = {}; DAYS.forEach((d) => (map[d] = []));
    data.classes.forEach((c) => c.days.forEach((d) => map[d]?.push(c)));
    Object.keys(map).forEach((d) => map[d].sort((a, b) => a.time.localeCompare(b.time)));
    return map;
  }, [data.classes]);
  const today = todayDayAbbr();
  return (
    <div>
      <SectionHead eyebrow="Weekly agenda" title="Schedule" />
      <div className="fr-schedule-grid">
        {DAYS.map((d) => (
          <div key={d} className={`fr-schedule-col ${d === today ? "fr-schedule-today" : ""}`}>
            <div className="fr-schedule-day">{DAY_FULL[d]}</div>
            {byDay[d].length === 0 && <div className="fr-empty fr-empty-small">No classes</div>}
            {byDay[d].map((c) => (<div className="fr-schedule-item" key={c.id + d}><div className="fr-schedule-time">{c.time}</div><div className="fr-schedule-name">{c.name}{c.year && <span className="fr-schedule-year"> · {c.year}</span>}</div><div className="fr-schedule-room">{c.room || "Room TBD"}</div></div>))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TasksView({ data, persist }) {
  const [text, setText] = useState("");
  const [due, setDue] = useState("");
  function addTask(e) { e.preventDefault(); if (!text.trim()) return; persist({ ...data, tasks: [...data.tasks, { id: uid(), text: text.trim(), due, done: false }] }); setText(""); setDue(""); }
  function toggle(id) { persist({ ...data, tasks: data.tasks.map((t) => t.id === id ? { ...t, done: !t.done } : t) }); }
  function remove(id) { persist({ ...data, tasks: data.tasks.filter((t) => t.id !== id) }); }
  const open = data.tasks.filter((t) => !t.done).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const done = data.tasks.filter((t) => t.done);
  return (
    <div>
      <SectionHead eyebrow="Personal" title="Tasks" />
      <form className="fr-toolbar" onSubmit={addTask}>
        <label className="fr-field fr-field-inline" style={{ flex: 1 }}><span>New task</span><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Grade unit 3 quizzes" /></label>
        <label className="fr-field fr-field-inline"><span>Due</span><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        <button type="submit" className="fr-btn fr-btn-primary"><Plus size={15} /> Add</button>
      </form>
      <div className="fr-list" style={{ marginTop: 16 }}>
        {open.length === 0 && done.length === 0 && <div className="fr-empty">No tasks yet.</div>}
        {open.map((t) => (<div className="fr-task-row" key={t.id}><button className="fr-checkbox" onClick={() => toggle(t.id)} aria-label="Mark done" /><span className="fr-task-text">{t.text}</span>{t.due && <span className="fr-tag">{t.due}</span>}<button className="fr-icon-btn" onClick={() => remove(t.id)}><Trash2 size={13} /></button></div>))}
        {done.length > 0 && (<><h3 className="fr-subhead" style={{ marginTop: 18 }}>Completed</h3>{done.map((t) => (<div className="fr-task-row fr-task-done" key={t.id}><button className="fr-checkbox fr-checkbox-checked" onClick={() => toggle(t.id)} aria-label="Mark not done"><Check size={11} /></button><span className="fr-task-text">{t.text}</span><button className="fr-icon-btn" onClick={() => remove(t.id)}><Trash2 size={13} /></button></div>))}</>)}
      </div>
    </div>
  );
}

function SLStyles() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&family=Source+Serif+4:wght@600&display=swap');
      .sl-app { --sidebar: #3F0E40; --sidebar-hover: #350A36; --sidebar-active: #542753; --accent: #1264A3; --accent-2: #007A5A; --danger: #C0564F; --text-dim: #BCABBD; --text-bright: #FFFFFF; --paper: #FFFFFF; --paper-line: #E8E4DE; --rule: #DDD9D0; --ink: #1D1C1D; --ink-soft: #616061; --green: #007A5A; --brass: #B8863B; --red: #A63D40; font-family: 'IBM Plex Sans', sans-serif; color: var(--ink); background: var(--sidebar); min-height: 100vh; display: flex; width: 100%; }
      .sl-app * { box-sizing: border-box; }
      .sl-boot { align-items: center; justify-content: center; }
      .sl-boot-text { color: var(--text-bright); font-size: 15px; }
      .sl-login-wrap { align-items: center; justify-content: center; padding: 32px; background: radial-gradient(circle at 30% 20%, #241F35, var(--sidebar)); }
      .sl-login-card { background: #FFFDF8; border-radius: 8px; max-width: 400px; width: 100%; padding: 34px 30px; box-shadow: 0 20px 50px rgba(0,0,0,0.35); }
      .sl-login-mark { width: 40px; height: 40px; border-radius: 9px; background: var(--sidebar); color: #fff; display: flex; align-items: center; justify-content: center; margin-bottom: 14px; }
      .sl-login-title { font-family: 'Source Serif 4', serif; font-size: 26px; margin: 0 0 8px; font-weight: 600; }
      .sl-login-sub { color: var(--ink-soft); font-size: 13.5px; line-height: 1.5; margin: 0 0 18px; }
      .sl-login-form { display: flex; flex-direction: column; gap: 14px; }
      .sl-login-note { font-size: 11.5px; color: var(--ink-soft); margin-top: 16px; }
      .sl-auth-tabs { display: flex; gap: 4px; background: #F1EEE4; border-radius: 7px; padding: 3px; margin-bottom: 18px; }
      .sl-auth-tab { flex: 1; border: none; background: none; padding: 8px; font-size: 12.5px; font-weight: 600; color: var(--ink-soft); border-radius: 5px; cursor: pointer; font-family: inherit; }
      .sl-auth-tab-active { background: #fff; color: var(--ink); box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
      .sl-auth-error { background: #fbeceb; color: var(--red); font-size: 12px; padding: 8px 10px; border-radius: 6px; display: flex; align-items: center; gap: 6px; }
      .sl-auth-success { background: #E6F5EF; color: var(--accent-2); font-size: 12px; padding: 8px 10px; border-radius: 6px; display: flex; align-items: center; gap: 6px; }
      .sl-forgot-link { background: none; border: none; color: var(--accent); font-size: 12px; cursor: pointer; padding: 2px 0; text-align: center; font-family: inherit; }
      .sl-field { display: flex; flex-direction: column; gap: 5px; font-size: 13px; }
      .sl-field span { font-weight: 500; color: var(--ink-soft); font-size: 12px; }
      .sl-field input, .sl-field select { border: 1px solid var(--rule); background: #fff; padding: 9px 10px; font-size: 14px; border-radius: 5px; font-family: inherit; }
      .sl-field input:focus, .sl-field select:focus { outline: 2px solid var(--accent-2); outline-offset: 1px; }
      .sl-btn { border: none; cursor: pointer; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; padding: 10px 16px; border-radius: 6px; font-family: inherit; }
      .sl-btn-primary { background: var(--accent-2); color: #fff; width: 100%; justify-content: center; }
      .sl-btn-primary:hover { background: #3d8a70; }
      .sl-btn-mini { background: var(--accent-2); color: #fff; padding: 6px 10px; font-size: 12px; }
      .sl-sidebar { width: 250px; flex-shrink: 0; background: var(--sidebar); color: var(--text-bright); display: flex; flex-direction: column; min-height: 100vh; }
      .sl-workspace-head { padding: 16px 16px 12px; border-bottom: 1px solid rgba(255,255,255,0.08); }
      .sl-workspace-name { font-family: 'Source Serif 4', serif; font-weight: 600; font-size: 15px; display: flex; align-items: center; gap: 6px; color: var(--text-bright); margin-bottom: 12px; }
      .sl-user-chip { display: flex; align-items: center; gap: 8px; }
      .sl-avatar { width: 26px; height: 26px; border-radius: 6px; background: var(--accent-2); color: #fff; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
      .sl-avatar-tiny { width: 20px; height: 20px; font-size: 9px; border-radius: 5px; }
      .sl-user-name { font-size: 12.5px; font-weight: 600; line-height: 1.2; }
      .sl-user-dept { font-size: 10.5px; color: var(--text-dim); }
      .sl-scroll { flex: 1; overflow-y: auto; padding: 10px 8px; }
      .sl-sidebar-section { margin-bottom: 18px; }
      .sl-section-label { display: flex; align-items: center; justify-content: space-between; padding: 4px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-dim); font-weight: 600; }
      .sl-add-btn { background: none; border: none; color: var(--text-dim); cursor: pointer; display: flex; padding: 2px; }
      .sl-add-btn:hover { color: var(--text-bright); }
      .sl-item { width: 100%; display: flex; align-items: center; gap: 8px; background: none; border: none; color: var(--text-dim); font-size: 13.5px; padding: 6px 8px; border-radius: 6px; cursor: pointer; text-align: left; font-family: inherit; position: relative; }
      .sl-item:hover { background: var(--sidebar-hover); color: var(--text-bright); }
      .sl-item-active { background: var(--sidebar-active); color: var(--text-bright); font-weight: 600; }
      .sl-item-unread { color: var(--text-bright); font-weight: 700; }
      .sl-dot { width: 9px; height: 9px; border-radius: 50%; background: #E01E5A; margin-left: auto; }
      .sl-new-channel { display: flex; gap: 6px; padding: 4px 8px 8px; }
      .sl-new-channel input { flex: 1; background: var(--sidebar-hover); border: 1px solid rgba(255,255,255,0.1); color: var(--text-bright); padding: 6px 8px; border-radius: 5px; font-size: 12.5px; }
      .sl-empty-mini { padding: 4px 8px; font-size: 12px; color: var(--text-dim); font-style: italic; }
      .sl-logout { margin: 10px 12px 14px; background: transparent; border: 1px solid rgba(255,255,255,0.12); color: var(--text-dim); font-size: 12px; padding: 8px 10px; display: flex; align-items: center; gap: 6px; cursor: pointer; border-radius: 6px; }
      .sl-logout:hover { color: var(--text-bright); border-color: rgba(255,255,255,0.3); }
      .sl-main { flex: 1; background: var(--paper); min-height: 100vh; display: flex; flex-direction: column; }
      .sl-error-bar { background: #fbeceb; color: var(--red); padding: 8px 16px; font-size: 12px; display: flex; align-items: center; gap: 6px; }
      .sl-chat { flex: 1; display: flex; flex-direction: column; height: 100vh; }
      .sl-chat-head { padding: 16px 24px 12px; border-bottom: 1px solid var(--paper-line); background: #fff; }
      .sl-chat-title { font-family: 'Source Serif 4', serif; font-weight: 600; font-size: 18px; display: flex; align-items: center; gap: 6px; }
      .sl-chat-sub { font-size: 12.5px; color: var(--ink-soft); margin-top: 2px; }
      .sl-chat-scroll { flex: 1; overflow-y: auto; padding: 16px 24px; }
      .sl-empty { color: var(--ink-soft); font-style: italic; font-size: 13.5px; padding: 20px 0; }
      .sl-msg { display: flex; gap: 12px; padding: 4px 0; }
      .sl-msg-grouped { padding-top: 1px; }
      .sl-msg-time-gutter { width: 30px; flex-shrink: 0; font-size: 10.5px; color: var(--ink-soft); opacity: 0; transition: opacity 0.1s; text-align: center; padding-top: 2px; }
      .sl-msg:hover .sl-msg-time-gutter { opacity: 1; }
      .sl-msg-body { flex: 1; min-width: 0; }
      .sl-msg-head { display: flex; align-items: baseline; gap: 8px; }
      .sl-msg-author { font-weight: 700; font-size: 13.5px; }
      .sl-msg-time { font-size: 11px; color: var(--ink-soft); }
      .sl-msg-text { font-size: 14px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
      .sl-composer { display: flex; gap: 10px; padding: 14px 24px 20px; }
      .sl-composer input { flex: 1; border: 1px solid var(--rule); border-radius: 8px; padding: 11px 14px; font-size: 14px; font-family: inherit; }
      .sl-composer input:focus { outline: 2px solid var(--accent-2); outline-offset: 1px; }
      .sl-send-btn { background: var(--accent-2); color: #fff; border: none; border-radius: 8px; width: 42px; display: flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; }
      .sl-send-btn:hover { background: #3d8a70; }
      .sl-tool-wrap { flex: 1; overflow-y: auto; }
      .sl-tool-scroll { max-width: 940px; margin: 0 auto; padding: 34px 32px 60px; }
      .sl-overview-hint { font-size: 12.5px; color: var(--ink-soft); margin-top: 22px; }
      .sl-inline-link { background: none; border: none; color: var(--green); font-weight: 600; cursor: pointer; padding: 0; font-family: inherit; font-size: inherit; }
      .fr-section-head { margin-bottom: 20px; }
      .fr-eyebrow { font-family: 'IBM Plex Mono', monospace; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--brass); margin-bottom: 4px; }
      .fr-section-head h2 { font-family: 'Source Serif 4', serif; font-size: 25px; margin: 0; font-weight: 600; }
      .fr-stat-row { display: flex; gap: 12px; margin-bottom: 24px; }
      .fr-stat-card { background: #fff; border: 1px solid var(--rule); padding: 14px 18px; flex: 1; border-radius: 8px; }
      .fr-stat-num { font-family: 'Source Serif 4', serif; font-size: 27px; font-weight: 700; color: var(--green); }
      .fr-stat-label { font-size: 11.5px; color: var(--ink-soft); text-transform: uppercase; letter-spacing: 0.05em; }
      .fr-columns { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; }
      .fr-columns-2 { grid-template-columns: repeat(2, 1fr); }
      .fr-subhead { font-family: 'Source Serif 4', serif; font-size: 14.5px; font-weight: 600; margin: 0 0 8px; }
      .fr-list { display: flex; flex-direction: column; gap: 7px; }
      .fr-row { display: flex; gap: 10px; background: #fff; border: 1px solid var(--rule); padding: 9px 11px; align-items: flex-start; border-radius: 6px; }
      .fr-row-time { font-family: 'IBM Plex Mono', monospace; font-size: 11.5px; color: var(--brass); display: flex; align-items: center; gap: 4px; white-space: nowrap; padding-top: 1px; }
      .fr-row-main { flex: 1; min-width: 0; }
      .fr-row-title { font-weight: 600; font-size: 13px; }
      .fr-row-sub { font-size: 11px; color: var(--ink-soft); display: flex; align-items: center; gap: 3px; margin-top: 3px; flex-wrap: wrap; }
      .fr-tag { display: inline-flex; align-items: center; gap: 3px; font-family: 'IBM Plex Mono', monospace; font-size: 10px; background: #F1EEE4; color: var(--ink-soft); padding: 2px 6px; border-radius: 4px; margin-left: 6px; }
      .fr-empty { color: var(--ink-soft); font-size: 12.5px; font-style: italic; padding: 10px 0; }
      .fr-empty-small { padding: 5px 0; font-size: 11.5px; }
      .fr-card { background: #fff; border: 1px solid var(--rule); padding: 16px; margin-bottom: 10px; border-radius: 8px; }
      .fr-field { display: flex; flex-direction: column; gap: 5px; font-size: 13px; }
      .fr-field span { font-weight: 500; color: var(--ink-soft); font-size: 11.5px; }
      .fr-field input, .fr-field select, textarea { font-family: inherit; border: 1px solid var(--rule); background: #fff; padding: 8px 10px; font-size: 13.5px; color: var(--ink); border-radius: 5px; }
      .fr-field-inline { flex-direction: row; align-items: center; gap: 8px; }
      .fr-field-inline span { white-space: nowrap; }
      .fr-form-grid { display: grid; grid-template-columns: 1.3fr 0.9fr 1fr 1fr 0.8fr; gap: 12px; align-items: end; }
      .fr-edit-form { padding: 2px 0; }
      .fr-edit-actions { display: flex; gap: 10px; margin-top: 12px; }
      .fr-field-days { grid-column: 1 / -1; }
      .fr-form-submit { grid-column: 1 / -1; justify-self: start; }
      .fr-day-picker { display: flex; gap: 6px; flex-wrap: wrap; }
      .fr-day-pill { border: 1px solid var(--rule); background: #fff; padding: 6px 10px; font-size: 12px; cursor: pointer; border-radius: 5px; }
      .fr-day-pill-active { background: var(--green); color: #fff; border-color: var(--green); }
      .fr-btn { font-family: inherit; border: none; cursor: pointer; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; padding: 9px 15px; border-radius: 6px; }
      .fr-btn-primary { background: var(--green); color: #fff; }
      .fr-btn-primary:hover { background: #2f7259; }
      .fr-btn-ghost { background: transparent; border: 1px solid var(--rule); color: var(--ink); padding: 7px 11px; }
      .fr-toolbar { display: flex; gap: 16px; align-items: end; flex-wrap: wrap; margin-bottom: 14px; }
      .fr-attendance-summary { display: flex; gap: 12px; margin-left: auto; font-size: 12px; align-items: center; }
      .fr-att-count { display: flex; align-items: center; gap: 5px; color: var(--ink-soft); }
      .fr-att-count i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
      .fr-class-head { display: flex; justify-content: space-between; align-items: center; cursor: pointer; }
      .fr-class-head-right { display: flex; align-items: center; gap: 10px; }
      .fr-chevron { transition: transform 0.15s ease; color: var(--ink-soft); }
      .fr-chevron-open { transform: rotate(180deg); }
      .fr-icon-btn { background: none; border: none; color: var(--ink-soft); cursor: pointer; padding: 4px; display: inline-flex; }
      .fr-icon-btn:hover { color: var(--red); }
      .fr-class-body { border-top: 1px dashed var(--rule); margin-top: 14px; padding-top: 14px; }
      .fr-student-add { display: flex; gap: 8px; margin-bottom: 12px; }
      .fr-student-add input { flex: 1; border: 1px solid var(--rule); padding: 8px 10px; font-size: 13px; border-radius: 5px; }
      .fr-student-grid { display: flex; flex-wrap: wrap; gap: 8px; }
      .fr-student-chip { background: #F1EEE4; padding: 5px 8px 5px 10px; border-radius: 20px; font-size: 12px; display: flex; align-items: center; gap: 6px; }
      .fr-student-chip button { background: none; border: none; cursor: pointer; color: var(--ink-soft); display: flex; }
      .fr-att-list { display: flex; flex-direction: column; }
      .fr-att-row { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; background: none; border: none; border-bottom: 1px solid var(--paper-line); padding: 9px 4px; cursor: pointer; font-family: inherit; }
      .fr-att-row:last-child { border-bottom: none; }
      .fr-att-row:hover { background: #FBF8F0; }
      .fr-att-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
      .fr-att-name { flex: 1; font-size: 13px; }
      .fr-att-status { font-size: 11.5px; font-weight: 600; font-family: 'IBM Plex Mono', monospace; }
      .fr-hint { font-size: 11.5px; color: var(--ink-soft); margin-top: 10px; }
      .fr-table-wrap { overflow-x: auto; border: 1px solid var(--rule); background: #fff; border-radius: 8px; }
      .fr-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .fr-table th, .fr-table td { border-bottom: 1px solid var(--paper-line); padding: 8px 11px; text-align: left; white-space: nowrap; }
      .fr-table th { background: #F1EEE4; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; color: var(--ink-soft); font-weight: 600; }
      .fr-th-assignment { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .fr-th-assignment small { color: var(--ink-soft); font-weight: 400; }
      .fr-score-input { width: 54px; border: 1px solid var(--rule); padding: 5px 6px; font-size: 12px; border-radius: 4px; }
      .fr-avg-cell { font-family: 'IBM Plex Mono', monospace; font-weight: 600; color: var(--green); }
      .fr-schedule-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 10px; }
      .fr-schedule-col { background: #fff; border: 1px solid var(--rule); padding: 12px 10px; min-height: 130px; border-radius: 8px; }
      .fr-schedule-today { border-color: var(--green); box-shadow: 0 0 0 1px var(--green); }
      .fr-schedule-day { font-family: 'Source Serif 4', serif; font-weight: 600; font-size: 12.5px; margin-bottom: 8px; }
      .fr-schedule-item { border-top: 1px dashed var(--rule); padding-top: 6px; margin-top: 6px; }
      .fr-schedule-time { font-family: 'IBM Plex Mono', monospace; font-size: 10.5px; color: var(--brass); }
      .fr-schedule-name { font-size: 11.5px; font-weight: 600; margin-top: 1px; }
      .fr-schedule-year { font-weight: 400; color: var(--ink-soft); }
      .fr-schedule-room { font-size: 10.5px; color: var(--ink-soft); }
      .fr-task-row { display: flex; align-items: center; gap: 10px; background: #fff; border: 1px solid var(--rule); padding: 9px 11px; border-radius: 6px; }
      .fr-task-done { opacity: 0.55; }
      .fr-task-text { flex: 1; font-size: 13px; }
      .fr-checkbox { width: 17px; height: 17px; border: 1.5px solid var(--rule); background: #fff; cursor: pointer; display: flex; align-items: center; justify-content: center; color: #fff; flex-shrink: 0; padding: 0; border-radius: 4px; }
      .fr-checkbox-checked { background: var(--green); border-color: var(--green); }
      .sl-workspace-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
      .sl-gear-btn { background: none; border: none; color: var(--text-dim); cursor: pointer; display: flex; padding: 4px; border-radius: 5px; }
      .sl-gear-btn:hover { color: var(--text-bright); background: rgba(255,255,255,0.08); }
      .sl-modal-overlay { position: fixed; inset: 0; background: rgba(29,28,29,0.45); display: flex; align-items: center; justify-content: center; z-index: 50; }
      .sl-modal { background: #fff; width: 520px; max-width: 92vw; max-height: 84vh; border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 20px 50px rgba(0,0,0,0.35); }
      .sl-modal-head { display: flex; align-items: center; justify-content: space-between; padding: 18px 20px 14px; border-bottom: 1px solid var(--paper-line); }
      .sl-modal-head h2 { font-family: 'Source Serif 4', serif; font-size: 19px; margin: 0; font-weight: 600; }
      .sl-icon-btn { background: none; border: none; color: var(--ink-soft); cursor: pointer; padding: 5px; display: inline-flex; border-radius: 5px; }
      .sl-icon-btn:hover { background: #F1EEE4; color: var(--ink); }
      .sl-icon-btn-accent { color: var(--accent-2); }
      .sl-modal-tabs { display: flex; gap: 4px; padding: 12px 20px 0; border-bottom: 1px solid var(--paper-line); }
      .sl-modal-tab { background: none; border: none; padding: 8px 4px; margin-right: 18px; font-size: 13.5px; font-weight: 600; color: var(--ink-soft); cursor: pointer; border-bottom: 2px solid transparent; font-family: inherit; }
      .sl-modal-tab-active { color: var(--ink); border-bottom-color: var(--accent); }
      .sl-modal-body { padding: 20px; overflow-y: auto; }
      .sl-settings-form { display: flex; flex-direction: column; gap: 14px; max-width: 320px; }
      .sl-settings-row { display: flex; gap: 10px; margin-top: 6px; }
      .sl-btn-danger { background: transparent; border: 1px solid var(--rule); color: var(--danger); }
      .sl-btn-danger:hover { background: #fbeceb; }
      .sl-channel-settings-list { display: flex; flex-direction: column; gap: 10px; }
      .sl-channel-settings-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; border: 1px solid var(--rule); border-radius: 8px; padding: 10px 12px; }
      .sl-channel-settings-fields { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; }
      .sl-channel-name-edit { display: flex; align-items: center; gap: 4px; color: var(--ink-soft); }
      .sl-channel-name-edit input { border: none; font-size: 13.5px; font-weight: 600; color: var(--ink); padding: 2px 0; font-family: inherit; width: 100%; }
      .sl-channel-name-edit input:focus { outline: none; border-bottom: 1px solid var(--accent); }
      .sl-channel-topic-edit { border: none; font-size: 12px; color: var(--ink-soft); padding: 2px 0; font-family: inherit; }
      .sl-channel-topic-edit:focus { outline: none; border-bottom: 1px solid var(--accent); }
      .sl-channel-settings-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }

      .sl-member-row { display: flex; align-items: center; gap: 10px; border: 1px solid var(--rule); border-radius: 8px; padding: 9px 12px; }
      .sl-member-info { flex: 1; min-width: 0; }
      .sl-member-name { font-size: 13px; font-weight: 600; color: var(--ink); }
      .sl-member-you { font-weight: 400; color: var(--ink-soft); font-size: 11.5px; }
      .sl-member-dept { font-size: 11px; color: var(--ink-soft); }
      .sl-btn-admin-active { background: var(--accent-2); color: #fff; border-color: var(--accent-2); }

      .sl-import-hint { font-size: 12.5px; color: var(--ink-soft); line-height: 1.5; margin: 0 0 12px; }
      .sl-import-hint code { background: #F1EEE4; padding: 1px 5px; border-radius: 4px; font-size: 11.5px; }
      .sl-import-textarea { width: 100%; border: 1px solid var(--rule); border-radius: 6px; padding: 10px 12px; font-family: 'IBM Plex Mono', monospace; font-size: 12.5px; resize: vertical; }
      .sl-import-row { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; }
      .sl-import-count { font-size: 12px; color: var(--ink-soft); }
      .sl-import-results { margin-top: 18px; border-top: 1px solid var(--paper-line); padding-top: 14px; }
      .sl-import-results-head { display: flex; align-items: center; justify-content: space-between; font-size: 12.5px; font-weight: 600; margin-bottom: 10px; }
      .sl-import-result-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 10px; border: 1px solid var(--rule); border-radius: 6px; margin-bottom: 6px; font-size: 12.5px; }
      .sl-import-result-fail { border-color: #E3B8B6; background: #fbeceb; }
      .sl-import-result-email { font-weight: 600; }
      .sl-import-result-pass code { background: #F1EEE4; padding: 2px 6px; border-radius: 4px; font-family: 'IBM Plex Mono', monospace; }
      .sl-import-result-error { color: var(--danger); font-size: 11.5px; }

      .fr-bulk-add { border: 1px dashed var(--rule); border-radius: 6px; padding: 10px; margin-bottom: 12px; background: #FBFAF7; }
      .fr-bulk-add textarea { width: 100%; border: 1px solid var(--rule); border-radius: 5px; padding: 8px 10px; font-size: 12.5px; font-family: inherit; resize: vertical; }
      .fr-bulk-add-row { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; }

      .fr-preset-row { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
      .fr-preset-chip { display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--rule); background: #fff; color: var(--ink); font-size: 12px; font-weight: 500; padding: 7px 11px; border-radius: 20px; cursor: pointer; font-family: inherit; }
      .fr-preset-chip:hover:not(:disabled) { border-color: var(--green); color: var(--green); }
      .fr-preset-chip:disabled { opacity: 0.55; cursor: default; }
      .fr-preset-chip-manual { background: #F1EEE4; border-style: dashed; }

      @media (max-width: 860px) { .sl-app { flex-direction: column; } .sl-sidebar { width: 100%; min-height: auto; max-height: 40vh; } .fr-columns { grid-template-columns: 1fr; } .fr-form-grid { grid-template-columns: 1fr 1fr; } .fr-schedule-grid { grid-template-columns: repeat(2, 1fr); } }
    `}</style>
  );
}
