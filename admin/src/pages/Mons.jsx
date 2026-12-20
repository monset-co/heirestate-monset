// Mons, the team's assistant (admin/worker/mons.js), as a Messenger-style chat: the team's shared
// chat, where everyone's messages arrive live for everyone, or your private one (?chat=me), where she
// also leaves you reminders and suggestions of her own (admin/worker/nudges.js). The private one is
// also the panel on every desktop page (MonsPanel, in Shell.jsx), which tells her the page. Files can be
// dropped, pasted or attached (screenshots, flyers, PDF price lists): they go to the mons-uploads
// bucket and the Worker hands them to her with the message.
import { Check, ChevronDown, Copy, Pause, Download, FileText, Mic, Paperclip, Pencil, Send, Sparkles, Square, Undo2, X } from "lucide-react";
import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { supabase, run } from "../supabase";
import { api } from "../api";
import { useMe } from "../me";
import { SkeletonRows, toast } from "../motion";
import { ErrorNote, Modal, btn, btnGhost, card, input } from "../ui";
import { usePropertyPeek } from "../PropertyPeek";
import { when } from "../crm";
import MonsUsage from "../MonsUsage";
import { Viewer, kindOf } from "./FilesTab";
import { DesignView, isDesign } from "../Design";

// what she can read, as the mons-uploads bucket and the Worker allow (admin/worker/mons.js FILE_TYPES)
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf", "text/plain", "text/csv", DOCX, XLSX];
// a file's type by its ending first: Windows calls a .csv an Excel file, and some phones send none
const BY_END = { csv: "text/csv", txt: "text/plain", pdf: "application/pdf", docx: DOCX, xlsx: XLSX, jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };
const typeOf = (f) => BY_END[f.name.split(".").pop().toLowerCase()] ?? f.type;
const MAX_FILES = 5;
const MAX_MB = 10;
const UPLOADS = "mons-uploads";
// the browser's own speech-to-text (Chrome, Edge, Safari; not Firefox, where the mic button hides)
const Speech = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);

// the tab opened on the tap itself: opened after the link comes back, Safari blocks it
async function openFile(f) {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  try {
    const { signedUrl } = await run(supabase.storage.from(UPLOADS).createSignedUrl(f.path, 300));
    if (!tab) throw new Error("Your browser blocked the new tab. Allow pop-ups for the admin, or download the file.");
    tab.location.href = signedUrl;
  } catch (e) {
    tab?.close();
    throw e;
  }
}
const isWord = (f) => /\.docx$/i.test(f.name);
// what opens in the admin's own full-screen viewer (FilesTab's): the rest still opens in a tab
const inApp = (f) => isWord(f) || isDesign(f) || ["pdf", "image", "csv"].includes(kindOf(f.name));
async function download(f) {
  const { signedUrl } = await run(supabase.storage.from(UPLOADS).createSignedUrl(f.path, 300, { download: f.name }));
  location.assign(signedUrl); // served as an attachment, so the page stays put
}

// A Word draft Mons made, laid out like Word, inside the admin (the file never leaves for an
// outside viewer). docx-preview draws it into a shadow root; its stylesheet is handed over as a
// constructed sheet, because the admin's CSP refuses <style> elements (style-src 'self').
function DocPreview({ file, onClose }) {
  const host = useRef(null);
  const [state, setState] = useState({ loading: true });
  const [actual, setActual] = useState(false); // true: the page at its real size, to read small print
  const [shrunk, setShrunk] = useState(false); // the page is drawn smaller than its real size
  const fitRef = useRef(null);
  const actualRef = useRef(actual);
  actualRef.current = actual;
  useEffect(() => fitRef.current?.(), [actual]);
  useEffect(() => {
    let alive = true;
    let href;
    let ro;
    (async () => {
      try {
        const { signedUrl } = await run(supabase.storage.from(UPLOADS).createSignedUrl(file.path, 300));
        const r = await fetch(signedUrl);
        if (!r.ok) throw new Error("The file is gone or its link expired. Try again.");
        const blob = await r.blob();
        if (!alive) return;
        href = URL.createObjectURL(blob);
        setState({ loading: true, href });
        const { renderAsync } = await import("docx-preview");
        if (!alive || !host.current) return;
        const root = host.current.shadowRoot ?? host.current.attachShadow({ mode: "open" });
        const body = document.createElement("div");
        const styles = document.createElement("div"); // never in the page: only read from
        root.replaceChildren(body);
        await renderAsync(blob, body, styles, { inWrapper: true, ignoreFonts: true, breakPages: true, renderChanges: true });
        const sheet = new CSSStyleSheet();
        sheet.replaceSync([...styles.querySelectorAll("style")].map((s) => s.textContent).join("\n"));
        root.adoptedStyleSheets = [sheet];
        // pages are drawn at paper width (A4 is 794px): shrunk to the screen's width, so a phone shows
        // the whole page width instead of a corner to scroll around
        const wrap = body.querySelector(".docx-wrapper");
        if (wrap) {
          // the widest page and the wrapper's 30px grey margin each side, measured once before any zoom
          const paper = Math.max(...[...wrap.querySelectorAll("section")].map((p) => p.offsetWidth)) + 60;
          const fitWidth = () => {
            if (!host.current) return;
            const z = Math.min(1, host.current.clientWidth / paper);
            setShrunk(z < 1);
            wrap.style.zoom = String(actualRef.current ? 1 : z);
          };
          fitRef.current = fitWidth;
          fitWidth();
          ro = new ResizeObserver(fitWidth);
          ro.observe(host.current);
        }
        if (alive) setState({ href });
      } catch (e) {
        if (alive) setState({ href, error: href ? "The preview can't be shown on this device, but you can download the Word file." : e.message || "The draft couldn't be shown" });
      }
    })();
    return () => {
      alive = false;
      ro?.disconnect();
      if (href) URL.revokeObjectURL(href);
    };
  }, [file.path]);
  return (
    <Modal open onClose={onClose} title={file.name} guard={false} wide>
      <div className="grid gap-3">
        <ErrorNote error={state.error} />
        {state.loading && <SkeletonRows n={4} />}
        <div ref={host} className="max-h-[70dvh] overflow-auto rounded-lg border border-line bg-sunken" aria-label={`Preview of ${file.name}`} />
        <div className="flex flex-wrap gap-2">
          {state.href && (
            <a href={state.href} download={file.name} className={btn}>
              <Download className="size-4" aria-hidden /> Download Word file
            </a>
          )}
          {shrunk && (
            <button type="button" className={btnGhost} onClick={() => setActual((a) => !a)} aria-pressed={actual}>
              {actual ? "Fit to screen" : "Actual size"}
            </button>
          )}
          <button type="button" className={btnGhost} onClick={onClose}>
            Close
          </button>
        </div>
        <p className="text-xs text-muted">A preview: Word shows the exact layout. Check every detail before it goes to a client.</p>
      </div>
    </Modal>
  );
}

// a message, new or changed, into the list. A change from realtime (a Confirm pressed) can leave out
// long columns it didn't change (Postgres sends unchanged large values as missing), so it's laid
// over the copy already here, never in place of it.
const merge = (list, row) => {
  const had = list.find((x) => x.id === row.id);
  const next = had ? { ...had, ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) } : row;
  return [...list.filter((x) => x.id !== row.id), next].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
};
const STARTERS = ["Brief me on today", "Which hot leads need a follow-up?", "Any 2BR for rent under ₱30,000?", "What's on the calendar this week?"];
// in the panel, what to ask about the page that's open
export function startersFor(page) {
  if (/^\/leads\/\d+/.test(page ?? "")) return ["Brief me on this lead", "Which listings fit them?", "Draft a follow-up message"];
  if (/^\/inventory\?(.*&)?open=\d+/.test(page ?? "")) return ["Who might want this unit?", "Write a post for this listing"];
  if (/^\/inventory/.test(page ?? "")) return ["What did we add this week?", "Any 2BR for rent under ₱30,000?"];
  if (/^\/calendar/.test(page ?? "")) return ["What's on this week?", "When am I free tomorrow?"];
  if (/^\/leads/.test(page ?? "")) return ["Which hot leads need a follow-up?", "Who's reserved and missing papers?"];
  return ["Brief me on today", "What should I do next?"];
}

// Mons writes a little Markdown: [links](/leads/12) to the admin's own pages, **bold** and lists.
// Only links inside the admin become links; anything else stays text.
function Rich({ text = "" }) {
  // the odd heading, divider or "* " bullet she slips in, made plain
  text = String(text ?? "").replace(/^#{1,6}\s+/gm, "").replace(/^\s*(---+|\*\*\*+)\s*$/gm, "").replace(/^(\s*)[*-]\s+/gm, "$1• ").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2").replace(/\n{3,}/g, "\n\n");
  return inline(text);
}
// links to the admin's own pages: one leading slash, never "//host" or "/\host" (off-site); and
// the public sites' pages (a listing's link for a client), which open in a new tab. Nothing else
// becomes a link, so an address from a client's message or a web page stays text.
// Bold is read again for links inside it (**[Ana](/leads/5)** is common); a full stop she puts
// inside the brackets is left out of the address.
const OURS = "https:\\/\\/(?:[a-z0-9-]+\\.)?heirestates\\.com(?![\\w-]|\\.[\\w-])(?:\\/[^\\s)\\]]*)?";
const PARTS = new RegExp(`(\\[[^\\]]+\\]\\(\\/(?![/\\\\])[^)\\s]*\\)|\\[[^\\]]+\\]\\(${OURS}\\)|${OURS}|\\*\\*[^*]+\\*\\*)`, "g");
const SITE_LINK = new RegExp(`^(?:\\[([^\\]]+)\\]\\((${OURS})\\)|(${OURS}))$`);
const linkCss = "font-medium underline decoration-gold/60 underline-offset-2 hover:decoration-gold";
// a link to an Inventory property (/inventory?open=12): opens its card here in the chat (the box in
// MonsChat), with "See in inventory" to go there; without a chat around it, a plain link
const Property = createContext(null);
export const propertyOf = (to) => Number(String(to ?? "").match(/^\/inventory\?(?:[^#]*&)?open=(\d+)/)?.[1]) || null;
function AdminLink({ to, className, children }) {
  const openProperty = useContext(Property);
  const id = propertyOf(to);
  if (id && openProperty)
    return (
      <button type="button" onClick={() => openProperty(id)} className={`${className} text-left`}>
        {children}
      </button>
    );
  return (
    <Link to={to} className={className}>
      {children}
    </Link>
  );
}
function inline(text) {
  return text.split(PARTS).map((s, i) => {
    if (!s) return null;
    const link = s.match(/^\[([^\]]+)\]\((\/(?![/\\])[^)\s]*)\)$/);
    if (link)
      return (
        <AdminLink key={i} to={link[2].replace(/[.,;:!?]+$/, "")} className={linkCss}>
          {link[1]}
        </AdminLink>
      );
    const site = s.match(SITE_LINK);
    if (site) {
      const url = (site[2] ?? site[3]).replace(/[.,;:!?]+$/, "");
      return (
        <Fragment key={i}>
          <a href={url} target="_blank" rel="noopener noreferrer" className={linkCss}>
            {site[1] ?? url}
          </a>
          {site[3]?.slice(url.length)}
        </Fragment>
      );
    }
    if (/^\*\*[^*]+\*\*$/.test(s)) return <strong key={i}>{inline(s.slice(2, -2))}</strong>;
    return <Fragment key={i}>{s}</Fragment>;
  });
}

// her reply as plain text to paste into WhatsApp or an email: admin links (which only the team can
// open) become their words, site links their full address, bold plain
export const plain = (text = "") =>
  String(text)
    .replace(/\[([^\]]+)\]\((\/(?![/\\])[^)\s]*)\)/g, "$1")
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, (_, label, url) => (label === url ? url : `${label}: ${url}`))
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)\*\s+/gm, "$1- ")
    .trim();

// A bigger change she proposed: Confirm runs it as whoever presses it; anyone in the chat can.
const STATE = { done: "Done", declined: "Not done", failed: "Didn't go through" };
function Proposal({ p, onAnswer }) {
  const [busy, setBusy] = useState(false);
  const answer = async (ok) => {
    setBusy(ok ? "confirm" : "no");
    try {
      await onAnswer(ok);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 rounded-lg border border-line bg-bg/60 p-2.5 text-xs">
      <p className="font-medium text-fg">
        <AdminLink to={p.url} className="hover:underline">
          {p.summary}
        </AdminLink>
      </p>
      {p.state === "pending" ? (
        <div className="mt-2 flex gap-2">
          <button type="button" className={`${btn} !px-3 !py-1.5 pointer-coarse:!py-2.5 !text-xs`} disabled={!!busy} onClick={() => answer(true)}>
            {busy === "confirm" ? "Confirming…" : "Confirm"}
          </button>
          <button type="button" className={`${btnGhost} !px-3 !py-1.5 pointer-coarse:!py-2.5 !text-xs`} disabled={!!busy} onClick={() => answer(false)}>
            Not now
          </button>
        </div>
      ) : (
        <p className={`mt-1 ${p.state === "failed" ? "text-danger" : "text-muted"}`}>
          {STATE[p.state] ?? p.state}
          {p.by && ` · ${p.by}`}
          {p.state === "failed" && p.note && `: ${p.note}`}
        </p>
      )}
    </div>
  );
}

// What a reply cost, small after the time; the full split on hover (mons_messages.usage)
const kfmt = new Intl.NumberFormat("en-PH", { notation: "compact", maximumFractionDigits: 1 });
function Cost({ u, total }) {
  const cached = u.prompt ? Math.round((u.cached / u.prompt) * 100) : 0;
  const tools = Object.entries(u.tools ?? {}).map(([k, v]) => `${k} ${kfmt.format(v)} chars`);
  const detail = [`Read ${u.prompt.toLocaleString("en-PH")} (${cached}% cached)`, `wrote ${u.output.toLocaleString("en-PH")}`, `thought ${u.thoughts.toLocaleString("en-PH")}`, `${u.rounds} round${u.rounds > 1 ? "s" : ""}`, u.cut && `cut off ${u.cut}× and carried on`, u.out_of_rounds && "ran out of steps for one message", ...tools].filter(Boolean).join(" · ");
  return (
    <span className="tabular-nums" title={detail}>
      {" "}
      · {kfmt.format(total)} tokens{cached > 0 && ` · ${cached}% cached`}
    </span>
  );
}

// While she works: three bouncing dots and a line that moves on every couple of seconds
const THINKING = ["Mons is thinking", "Looking it up", "Checking the records", "Putting it together"];
function Typing({ stopping }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, THINKING.length - 1)), 2500);
    return () => clearInterval(t);
  }, []);
  return (
    <p className="flex items-center gap-2 rounded-xl rounded-bl-sm border border-gold/40 bg-surface px-3 py-2 text-sm text-muted" role="status">
      <span className="flex gap-1" aria-hidden>
        {[0, 150, 300].map((d) => (
          <span key={d} className="size-1.5 rounded-full bg-gold motion-safe:animate-bounce" style={{ animationDelay: `${d}ms` }} />
        ))}
      </span>
      <span key={stopping ? "stop" : i} className="motion-safe:animate-[fade-in_300ms_ease-out]">
        {stopping ? "Stopping after this step" : THINKING[i]}…
      </span>
    </p>
  );
}

// alone: your private chat with her; page: the admin page it's asked from (the panel); onClose: the panel's ×
// what the page sends her on with, only ever when they press Carry on
const CARRY_ON = "Carry on with the next batch.";
// her reply left work for another batch: she ran out of steps, changes or room, or said so
const moreAfter = (m) => !!(m.usage?.out_of_rounds || m.usage?.out_of_writes || m.usage?.out_of_steps || /carry on/i.test(String(m.body).slice(-240)));

export function MonsChat({ alone = false, page = null, onClose, tabs }) {
  const me = useMe();
  const panel = !!onClose;
  const thread = alone ? (me?.email ?? "") : null;
  const ofThread = (qb) => (alone ? qb.eq("thread", thread) : qb.is("thread", null));
  const [msgs, setMsgs] = useState(null);
  const [people, setPeople] = useState({});
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState([]);
  const [drag, setDrag] = useState(false);
  const [preview, setPreview] = useState(null); // a Word draft being looked at
  const [design, setDesign] = useState(null); // a graphic she laid out, being looked at
  const [viewing, setViewing] = useState(null); // { file, url }: a PDF, photo or CSV being looked at
  const [openProperty, propertyBox] = usePropertyPeek(setError); // an Inventory property opened from her reply, over the chat
  const [stopping, setStopping] = useState(false);
  // a batch left to do: she always asks and waits; nothing is sent on until they press Carry on
  const spent = useRef(0); // tokens the task has used so far, said in the question
  const [pause, setPause] = useState(null); // { text }: the question shown above the box
  const box = useRef(null); // the message box, focused to edit a message back into it
  const runId = useRef(null); // the question she's working on, so Stop names that one and no other
  const sentAt = useRef(0); // when the last question went: a Stop right after it is a double-click on Send
  const end = useRef(null);
  const picker = useRef(null);
  const rec = useRef(null); // the dictation running, if any
  const [listening, setListening] = useState(false);
  const [hearing, setHearing] = useState(false); // the mic picks up a voice right now
  const [tidying, setTidying] = useState(false); // the dictated words are getting their punctuation
  const [paused, setPaused] = useState(false); // dictation paused: the words so far wait in the box; the mic carries on after them
  const [intro, setIntro] = useState(false); // phones: the line under "Mons" and the usage, folded away until asked
  // phones, while typing: the part of the screen above the keyboard. The chat is pinned there over
  // the tab bar, so the keyboard covers the tabs and the page doesn't slide up under the finger
  const [kb, setKb] = useState(null);
  const fit = () => {
    const vv = window.visualViewport;
    const next = !panel && vv && matchMedia("(pointer: coarse)").matches && document.activeElement === box.current ? { top: Math.round(vv.offsetTop), height: Math.round(vv.height) } : null;
    // only a real change re-draws the chat: scrolling fires this many times a second
    setKb((was) => (was?.top === next?.top && was?.height === next?.height ? was : next));
  };
  useEffect(() => {
    const vv = window.visualViewport;
    if (panel || !vv) return;
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => (vv.removeEventListener("resize", fit), vv.removeEventListener("scroll", fit));
  }, [panel]);

  const sendNow = useRef(null); // the latest send(), for when dictation ends
  // dictate into the box, after what's already typed; tap again to stop and send it
  function listen() {
    setPaused(false);
    if (rec.current) {
      rec.current.sendOnEnd = true; // sent once the last words are in (onend)
      return rec.current.stop();
    }
    const r = new Speech();
    r.lang = "en-PH"; // English with Filipino names and places; Tagalog words come through as heard
    r.continuous = true;
    r.interimResults = true;
    const before = text.trim() ? `${text.trim()} ` : "";
    r.said = before;
    r.onresult = (e) => setText((r.said = before + [...e.results].map((x) => x[0].transcript).join("")));
    r.onspeechstart = () => setHearing(true);
    r.onspeechend = () => setHearing(false);
    r.onerror = (e) => e.error !== "no-speech" && e.error !== "aborted" && setError(e.error === "not-allowed" ? "Allow the microphone for this site to talk to Mons." : `Dictation stopped: ${e.error}`);
    r.onend = async () => {
      rec.current = null;
      setListening(false);
      setHearing(false);
      if (r.dropped) return; // sent with Send, or the page closed: nothing to put back in the box
      // the browser gives bare words: Mons puts the commas and full stops in (the plain words if that fails)
      const raw = r.said.slice(before.length).trim();
      let said = r.said;
      // some phones' dictation already puts punctuation in: then there's nothing to add
      if (raw && !/[.,?!]/.test(raw)) {
        setTidying(true);
        said = before + (await api("mons/punctuate", { text: raw }).then((x) => x.text || raw, () => raw));
        setTidying(false);
        setText(said);
      }
      if (r.sendOnEnd && said.trim()) sendNow.current(null, said, true);
      else if (r.pausing) setPaused(true);
    };
    r.start();
    rec.current = r;
    setListening(true);
  }
  // pause: the browser can't hold a dictation open, so this one ends (its words get their punctuation)
  // and the mic starts a fresh one after them
  function pauseListening() {
    if (!rec.current) return;
    rec.current.pausing = true;
    rec.current.stop();
  }
  useEffect(() => () => rec.current && ((rec.current.dropped = true), rec.current.abort()), []);

  // dropped, pasted or picked: the ones she can read, up to five
  function add(list) {
    const all = [...list];
    const ok = all.filter((f) => FILE_TYPES.includes(typeOf(f)) && f.size <= MAX_MB * 1048576);
    setError(ok.length < all.length ? `Mons reads images, PDFs, Word, Excel (.xlsx), CSV and text files, up to ${MAX_MB} MB each. For an old .xls or .doc, save it in the newer format first.` : "");
    setFiles((fs) => [...fs, ...ok].slice(0, MAX_FILES));
  }

  useEffect(() => {
    if (alone && !thread) return;
    setMsgs(null);
    run(ofThread(supabase.from("mons_messages").select("*")).order("created_at", { ascending: false }).limit(200)).then((l) => setMsgs(l.reverse()), (e) => setError(e.message));
    run(supabase.from("admin_users").select("email,name")).then((l) => setPeople(Object.fromEntries(l.map((p) => [p.email, p.name]))), () => {});
    const ch = supabase
      .channel(`mons-${crypto.randomUUID()}`) // its own name: see Bell.jsx
      // INSERT: a new message; UPDATE: a proposal confirmed or turned down
      .on("postgres_changes", { event: "*", schema: "public", table: "mons_messages" }, ({ new: n }) => n?.id && (n.thread ?? null) === thread && setMsgs((l) => l && merge(l, n)))
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [thread]);

  // braces: Chrome's scrollIntoView now returns a Promise, which React would call as the cleanup
  useLayoutEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs?.length, busy, kb?.height]); // the keyboard coming up keeps the latest message in sight

  // a Word draft in the Word-like preview (it never goes to an outside viewer); PDFs, photos and
  // CSVs in the full-screen viewer; anything else in a new tab
  async function open(f) {
    if (isWord(f)) return setPreview(f);
    if (isDesign(f)) return setDesign(f);
    try {
      if (!inApp(f)) return await openFile(f);
      const { signedUrl } = await run(supabase.storage.from(UPLOADS).createSignedUrl(f.path, 300));
      setViewing({ file: f, url: signedUrl });
    } catch (e) {
      setError(e.message);
    }
  }

  // withFiles: a starter button sends just its words; typed or dictated words go with the files
  async function send(e, said = text, withFiles = said === text, auto = false) {
    e?.preventDefault();
    const body = said.trim();
    const sending = withFiles ? files : [];
    if ((!body && !sending.length) || busy) return;
    // a late result, or the punctuation coming back, would refill the box after it's cleared
    if (rec.current) (rec.current.dropped = true), rec.current.abort();
    setPaused(false);
    if (!auto) spent.current = 0; // their own message: a new task
    setPause(null);
    setBusy(true);
    setStopping(false);
    setError("");
    setText("");
    setFiles([]);
    try {
      const attachments = await Promise.all(
        sending.map(async (f) => {
          const path = `${crypto.randomUUID()}/${f.name.replace(/[^\w.\- ]+/g, "_").slice(-120) || "file"}`;
          // the storage's own words, not run()'s "sign in again": a refused upload says which file and why
          const { error } = await supabase.storage.from(UPLOADS).upload(path, f, { contentType: typeOf(f) });
          if (error) throw new Error(`${f.name} couldn't be uploaded: ${error.message}${error.statusCode ? ` (${error.statusCode})` : ""}`);
          return { path, name: f.name, type: typeOf(f), size: f.size };
        })
      );
      runId.current = crypto.randomUUID();
      sentAt.current = Date.now();
      const { messages } = await api("mons", { text: body, attachments, private: alone, page, run: runId.current });
      setMsgs((l) => messages.reduce(merge, l ?? []));
      const hers = messages.at(-1);
      // stopped: what they asked comes back into the box, to change and send again
      if (hers?.usage?.stopped) setText((t) => t || (auto ? "" : body));
      // batches left: she asks, and waits for Carry on
      else if (moreAfter(hers)) {
        spent.current += hers.tokens ?? 0;
        setPause({ text: `There's more to do${hers.usage?.big ? ` (this task has used ${spent.current.toLocaleString("en-PH")} tokens so far)` : ""}. Carry on with the next batch?` });
      }
    } catch (err) {
      if (err.more) {
        // out of room on the server mid-batch: a pause, not a failure. Her question is saved.
        setPause({ text: "I ran out of room for that message before I could finish. Carry on from where I stopped?" });
      } else {
        setError(err.message);
        if (!auto) {
          setText(body);
          setFiles(sending);
        }
      }
    }
    runId.current = null;
    setBusy(false);
    setStopping(false);
  }

  // only ever from their tap on Carry on
  function carryOn() {
    send(null, CARRY_ON, false, true);
  }

  sendNow.current = send;

  // Stop: she ends before her next step (mons.js stop); what she already did stays, with its Undo
  async function stop() {
    if (stopping || !runId.current) return; // still uploading files: nothing has reached her yet
    if (Date.now() - sentAt.current < 600) return; // Send double-clicked: its second click lands on Stop, in the same spot
    setStopping(true);
    try {
      await api("mons/stop", { run: runId.current });
    } catch (err) {
      setStopping(false);
      setError(err.message);
    }
  }

  // Edit: a message of yours back in the box, to change and send again
  function edit(m) {
    const draft = text;
    setText(m.body);
    // what was being typed isn't lost: Undo puts it back
    if (draft.trim() && draft !== m.body) toast("Your draft was replaced", { action: { label: "Undo", run: () => setText(draft) } });
    requestAnimationFrame(() => {
      const t = box.current;
      t?.focus();
      t?.setSelectionRange(t.value.length, t.value.length);
    });
  }

  async function decide(id, index, ok) {
    setError("");
    try {
      await api("mons/confirm", { id, index, ok });
      // the change arrives through realtime; fetch it too in case realtime is slow
      const l = await run(ofThread(supabase.from("mons_messages").select("*")).gte("id", id).order("id"));
      setMsgs((m) => l.reduce(merge, m ?? []));
    } catch (err) {
      setError(err.message);
    }
  }

  // one of her small changes taken back (mons.js undo); the message shows it struck through
  const [undoing, setUndoing] = useState(() => new Set()); // a double tap sends one undo, not two
  async function undo(id, index) {
    const k = `${id}:${index}`;
    if (undoing.has(k)) return;
    setUndoing((s) => new Set(s).add(k));
    setError("");
    try {
      const { changes } = await api("mons/undo", { id, index });
      setMsgs((l) => l.map((x) => (x.id === id ? { ...x, changes } : x)));
      toast("Undone");
    } catch (err) {
      setError(err.message);
    }
    setUndoing((s) => new Set([...s].filter((x) => x !== k)));
  }

  return (
    <Property.Provider value={openProperty}>
    <section
      aria-label="Mons"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDrag(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDrag(false);
        add(e.dataTransfer.files);
      }}
      className={`${card} relative flex flex-col overflow-hidden ${panel ? "h-full" : kb ? "!rounded-none" : "h-[calc(100dvh-var(--tabbar-h)-env(safe-area-inset-top)-env(safe-area-inset-bottom)-11rem)] min-h-[26rem] md:h-[calc(100dvh-5rem)]"}`}
      style={kb ? { position: "fixed", insetInline: 0, top: kb.top, height: kb.height, zIndex: 50 } : undefined}
    >
      {preview && <DocPreview file={preview} onClose={() => setPreview(null)} />}
      {design && <DesignView file={design} onClose={() => setDesign(null)} />}
      {viewing && <Viewer file={{ file_name: viewing.file.name }} url={viewing.url} onClose={() => setViewing(null)} />}
      {propertyBox}
      {drag && (
        <div className="pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-xl border-2 border-dashed border-gold bg-surface/90 text-sm text-fg" aria-hidden>
          <span className="flex items-center gap-2">
            <Paperclip className="size-4 text-gold-ink" /> Drop to send to Mons: screenshots, flyers, PDFs
          </span>
        </div>
      )}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
        <span className="grid size-10 place-items-center rounded-full bg-navy text-gold" aria-hidden>
          <Sparkles className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-xl text-ink">Mons</h1>
          <p className={`text-xs text-muted ${intro && !kb ? "" : "max-md:hidden"}`}>
            {panel
              ? "Your private chat. She sees the page you're on."
              : alone
                ? "Your private chat with her, where she also leaves you reminders and suggestions. Only you see it."
                : "Your assistant. She looks things up and handles notes, reminders and tasks; bigger changes wait for your Confirm. The whole team shares this chat."}
          </p>
        </div>
        {tabs}
        {!panel && (
          <button type="button" onClick={() => setIntro((o) => !o)} className={`${btnGhost} md:hidden`} aria-expanded={intro} aria-label={intro ? "Hide the intro" : "Show the intro"}>
            <ChevronDown className={`size-4 transition-transform ${intro ? "rotate-180" : ""}`} aria-hidden />
          </button>
        )}
        {panel ? (
          <button type="button" onClick={onClose} className={btnGhost} aria-label="Close Mons">
            <X className="size-4" aria-hidden />
          </button>
        ) : (
          <MonsUsage className={`w-full sm:w-64 ${intro && !kb ? "" : "max-md:hidden"}`} />
        )}
      </header>

      <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-bg/60 px-3 py-4 sm:px-5" aria-live="polite" aria-relevant="additions">
        {!msgs ? (
          <SkeletonRows n={3} />
        ) : (
          msgs.map((m, k) => {
            const mine = !m.from_mons && m.author === me?.email;
            // her latest reply, with a batch left to do: one tap sends her on to the next
            const more = m.from_mons && k === msgs.length - 1 && !pause && moreAfter(m);
            return (
              <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-sm sm:max-w-[70%] ${
                    m.from_mons ? "rounded-bl-sm border border-gold/40 bg-surface text-fg" : mine ? "rounded-br-sm bg-navy text-cream" : "rounded-bl-sm border border-line bg-surface text-fg"
                  }`}
                >
                  <p className="break-words whitespace-pre-wrap">{m.from_mons ? <Rich text={m.body} /> : m.body}</p>
                  {m.from_mons && m.body && (
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(plain(m.body)).then(() => toast("Copied, ready to paste"), () => setError("This browser wouldn't copy it. Select the text instead."))}
                      className="press -mb-1 mt-1 inline-flex items-center gap-1 rounded px-1.5 py-1 pointer-coarse:px-3 pointer-coarse:py-3 text-xs text-muted hover:bg-bg hover:text-fg"
                    >
                      <Copy className="size-3.5" aria-hidden /> Copy
                    </button>
                  )}
                  {mine && m.body && !m.attachments?.length && (
                    <button
                      type="button"
                      onClick={() => edit(m)}
                      disabled={busy}
                      className="press -mb-1 mt-1 inline-flex items-center gap-1 rounded px-1.5 py-1 pointer-coarse:px-3 pointer-coarse:py-3 text-xs text-cream/70 hover:bg-white/10 hover:text-cream disabled:opacity-50"
                      aria-label="Edit this message and send it again"
                    >
                      <Pencil className="size-3.5" aria-hidden /> Edit
                    </button>
                  )}
                  {m.attachments?.length > 0 && (
                    <ul className="mt-1.5 space-y-1 text-xs" aria-label="Files">
                      {m.attachments.map((f) => (
                        <li key={f.path} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => open(f)}
                            className={
                              inApp(f)
                                ? "press flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-bg px-2.5 py-2 text-left text-sm font-medium text-fg hover:border-muted/50"
                                : "flex min-w-0 items-center gap-1.5 text-left underline-offset-2 hover:underline"
                            }
                          >
                            {inApp(f) ? <FileText className="size-4 shrink-0 text-gold-ink" aria-hidden /> : <Paperclip className="size-3 shrink-0" aria-hidden />}
                            <span className="truncate">{f.name}</span>
                            {inApp(f) && <span className="ml-auto shrink-0 text-xs font-normal text-muted">Open</span>}
                          </button>
                          <button type="button" onClick={() => (isDesign(f) ? setDesign(f) : download(f).catch((e) => setError(e.message)))} className="grid size-9 pointer-coarse:size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg" aria-label={`Download ${f.name}`}>
                            <Download className="size-4" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {m.changes?.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs" aria-label="What Mons changed">
                      {m.changes.map((c, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          {c.undone ? <Undo2 className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden /> : <Check className="mt-0.5 size-3.5 shrink-0 text-gold-ink" aria-hidden />}
                          {c.undone ? (
                            <span className="text-muted">
                              <s>{c.text}</s> · undone by {c.undone}
                            </span>
                          ) : (
                            <AdminLink to={c.url} className="min-w-0 flex-1 hover:underline">
                              {c.text}
                            </AdminLink>
                          )}
                          {c.undo?.length > 0 && !c.undone && (
                            <button type="button" onClick={() => undo(m.id, i)} disabled={undoing.has(`${m.id}:${i}`)} className="-my-1 shrink-0 rounded px-1.5 py-1 pointer-coarse:px-3 pointer-coarse:py-3 font-medium text-accent-ink hover:bg-sunken disabled:opacity-50" aria-label={`Undo: ${c.text}`}>
                              Undo
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {m.proposals?.map((p, i) => (
                    <Proposal key={i} p={p} onAnswer={(ok) => decide(m.id, i, ok)} />
                  ))}
                  {more && (
                    <button type="button" className={`${btnGhost} mt-2 !px-3 !py-1.5 pointer-coarse:!py-2.5 !text-xs`} disabled={!!busy} onClick={() => send(null, "Carry on with the next batch.", false)}>
                      Carry on
                    </button>
                  )}
                  <p className={`mt-1 text-right text-[0.7rem] ${mine ? "text-cream/60" : "text-muted"}`}>
                    {m.from_mons ? "Mons" : mine ? "You" : (people[m.author] ?? String(m.author ?? "").split("@")[0])} ·{" "}
                    <time dateTime={m.created_at} title={when(m.created_at)}>
                      {new Date(m.created_at).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}
                    </time>
                    {m.usage?.rounds > 0 && <Cost u={m.usage} total={m.tokens} />}
                  </p>
                </div>
              </li>
            );
          })
        )}
        {msgs?.length === 0 && !busy && (
          <li className="px-2 py-8 text-center text-sm text-muted">
            <p>Hello! I'm Mons. Ask me about your leads, listings, schedule or files.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {(panel ? startersFor(page) : STARTERS).map((s) => (
                <button key={s} type="button" onClick={() => send(null, s)} className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm text-fg hover:border-muted/50">
                  {s}
                </button>
              ))}
            </div>
          </li>
        )}
        {busy && (
          <li className="flex justify-start">
            <Typing stopping={stopping} />
          </li>
        )}
        <li ref={end} aria-hidden />
      </ol>

      <div className="border-t border-line p-3">
        <ErrorNote error={error} />
        {/* a pause, not an error: the batch ran out of room, or the task used its budget */}
        {pause && !busy && (
          <div role="status" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-fg">
            <span className="min-w-0 flex-1 basis-56">{pause.text}</span>
            <button type="button" className={`${btn} !px-3 !py-1.5 !text-xs`} onClick={carryOn}>
              Carry on
            </button>
            <button type="button" className={`${btnGhost} !px-3 !py-1.5 !text-xs`} onClick={() => setPause(null)}>
              Stop here
            </button>
          </div>
        )}
        {panel && msgs?.length > 0 && !busy && !text && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {startersFor(page).map((s) => (
              <button key={s} type="button" onClick={() => send(null, s)} className="rounded-full border border-line bg-surface px-3 py-1 text-xs text-fg hover:border-muted/50">
                {s}
              </button>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Files to send">
            {files.map((f, i) => (
              <li key={i} className="flex max-w-[16rem] items-center gap-1 rounded-full border border-line bg-surface py-1 pr-1 pl-2.5 text-xs">
                <Paperclip className="size-3 shrink-0 text-muted" aria-hidden />
                <span className="truncate">{f.name}</span>
                <button type="button" onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))} className="-my-1.5 -mr-1 grid size-8 place-items-center rounded-full text-muted hover:text-fg" aria-label={`Remove ${f.name}`}>
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {(listening || tidying || paused) && (
          <p className="mb-2 flex items-center gap-2 rounded-full border border-danger/30 bg-danger/5 px-3 py-1.5 text-xs text-fg" role="status">
            {listening ? (
              <>
                <span className="relative flex size-2.5" aria-hidden>
                  <span className="absolute inset-0 rounded-full bg-danger opacity-75 motion-safe:animate-ping" />
                  <span className="relative size-2.5 rounded-full bg-danger" />
                </span>
                <span className="mic-bars flex h-4 items-center gap-0.5 text-danger" data-hearing={hearing || undefined} aria-hidden>
                  <i /><i /><i /><i /><i />
                </span>
                <span className="sr-only">Mic on</span>
                <span className="flex-1" aria-hidden>{hearing ? "Listening…" : "Mic on: go ahead and talk"}</span>
                <button type="button" onClick={pauseListening} className="-my-1 flex min-h-8 items-center gap-1 rounded-full border border-line bg-surface px-2.5 font-semibold text-fg pointer-coarse:min-h-10">
                  <Pause className="size-3.5" aria-hidden /> Pause
                </button>
              </>
            ) : paused && !tidying ? (
              <>
                <Pause className="size-3.5 text-muted" aria-hidden />
                <span className="flex-1">Paused. Tap the mic to carry on, or Send.</span>
                <button type="button" onClick={() => setPaused(false)} className="-my-1 min-h-8 rounded-full px-2.5 text-muted hover:text-fg pointer-coarse:min-h-10">
                  Done
                </button>
              </>
            ) : (
              <span className="text-muted motion-safe:animate-pulse">Adding punctuation…</span>
            )}
          </p>
        )}
        {/* while the keyboard is up, a tap on a button keeps it up: no jump between press and click */}
        <form onSubmit={send} onMouseDown={(e) => kb && e.target.closest("button") && e.preventDefault()} className="flex items-end gap-2">
          <input ref={picker} type="file" multiple hidden accept={[...FILE_TYPES, ".csv", ".xlsx", ".docx"].join(",")} onChange={(e) => (add(e.target.files), (e.target.value = ""))} />
          <button type="button" className={btnGhost} onClick={() => picker.current.click()} disabled={busy || files.length >= MAX_FILES} aria-label="Attach files">
            <Paperclip className="size-4" aria-hidden />
          </button>
          {Speech && (
            <button type="button" className={`${btnGhost} ${listening ? "!border-danger bg-danger/10 text-danger" : ""}`} onClick={listen} disabled={busy || tidying} aria-pressed={listening} aria-label={listening ? "Stop dictating and send" : paused ? "Carry on dictating" : "Dictate"}>
              <Mic className="size-4" aria-hidden />
            </button>
          )}
          <label className="flex-1">
            <span className="sr-only">Message Mons</span>
            <textarea
              ref={box}
              autoFocus={panel} // the panel opened to ask her something: type straight away
              rows={Math.min(6, text.split("\n").length)}
              maxLength={4000}
              value={text}
              readOnly={tidying}
              onFocus={fit}
              onBlur={() => setKb(null)}
              onChange={(e) => setText(e.target.value)}
              // a pasted screenshot becomes an attachment; pasted text stays text
              onPaste={(e) => {
                if (!e.clipboardData.files.length) return;
                e.preventDefault();
                add(e.clipboardData.files);
              }}
              // Enter sends only with a real keyboard: a phone's Enter is the new line
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(pointer: fine)").matches && send(e)}
              placeholder={matchMedia("(pointer: fine)").matches ? "Ask Mons… (Shift+Enter for a new line)" : "Ask Mons…"}
              className={`${input} resize-none`}
            />
          </label>
          {busy ? (
            <button type="button" className={btnGhost} onClick={stop} disabled={stopping} aria-label={stopping ? "Stopping" : "Stop Mons"}>
              <Square className="size-4 fill-current" aria-hidden />
            </button>
          ) : (
            <button className={btn} disabled={tidying || (!text.trim() && !files.length)} aria-label="Send">
              <Send className="size-4" aria-hidden />
            </button>
          )}
        </form>
      </div>
    </section>
    </Property.Provider>
  );
}

// the Mons page: the team's chat, or your own with her
export default function Mons() {
  const [params, setParams] = useSearchParams();
  const alone = params.get("chat") === "me";
  const tab = (on, label, to) => (
    <button type="button" onClick={() => setParams(to, { replace: true })} aria-pressed={on} className={`rounded-full px-3 py-1 text-xs font-semibold ${on ? "bg-navy text-cream" : "text-muted hover:text-fg"}`}>
      {label}
    </button>
  );
  const tabs = (
    <div className="flex rounded-full border border-line p-0.5" role="group" aria-label="Which chat">
      {tab(!alone, "Team", {})}
      {tab(alone, "Just me", { chat: "me" })}
    </div>
  );
  return <MonsChat key={alone ? "me" : "team"} alone={alone} tabs={tabs} />;
}
