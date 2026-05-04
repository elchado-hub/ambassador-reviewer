import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Upload, MapPin, Search, CheckCircle,
  Loader2, ChevronLeft, ChevronRight, Trophy,
  BarChart3, MessageSquare, Filter, Users, Eye
} from 'lucide-react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import {
  getFirestore, doc, setDoc, getDoc, onSnapshot, collection
} from 'firebase/firestore';

// ── FIREBASE ──────────────────────────────────────────────────────────────────
const firebaseConfig = {
  apiKey: "AIzaSyClucE6ktAPtMzytqMwVK6bTYGsL6IFPvU",
  authDomain: "ambassador-review.firebaseapp.com",
  projectId: "ambassador-review",
  storageBucket: "ambassador-review.firebasestorage.app",
  messagingSenderId: "407562427076",
  appId: "1:407562427076:web:a7550eb48a26400f9b0791"
};

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

// ── SESSION ───────────────────────────────────────────────────────────────────
function getOrCreateSession(): string {
  let id = localStorage.getItem('amb_session');
  if (!id) {
    id = 'r_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localStorage.setItem('amb_session', id);
  }
  return id;
}
const SESSION_ID = getOrCreateSession();

// ── CSV PARSER ────────────────────────────────────────────────────────────────
function parseCSV(str: string): string[][] {
  const arr: string[][] = [];
  let quote = false, row = 0, col = 0;
  for (let c = 0; c < str.length; c++) {
    const cc = str[c], nc = str[c + 1];
    arr[row] = arr[row] || [];
    arr[row][col] = arr[row][col] || '';
    if (cc === '"' && quote && nc === '"') { arr[row][col] += cc; c++; continue; }
    if (cc === '"') { quote = !quote; continue; }
    if (cc === ',' && !quote) { col++; continue; }
    if ((cc === '\n' || cc === '\r') && !quote) {
      if (cc === '\r' && nc === '\n') c++;
      row++; col = 0; continue;
    }
    arr[row][col] += cc;
  }
  return arr;
}

// ── TYPES ─────────────────────────────────────────────────────────────────────
interface Applicant {
  _id: string;
  _originalIndex: number;
  [key: string]: any;
}
interface ScoreEntry {
  score: number;
  comment: string;
  timestamp: string;
}
interface InsiderEntry {
  verdict: 'yes' | 'no' | 'unsure' | '';
  note: string;
  timestamp: string;
}

// ── CONSTANTS ─────────────────────────────────────────────────────────────────
const FONT = `-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', system-ui, sans-serif`;
const C = {
  red: '#d61f27',
  darkRed: '#b90808',
  black: '#111111',
  white: '#ffffff',
  bg: '#f2f2f2',
  sidebar: '#111111',
  card: '#ffffff',
  border: '#e8e8e8',
  muted: '#999999',
};

const socialConfig = [
  { key: 'Instagram', followersKey: 'Instagram Followers' },
  { key: 'Facebook', followersKey: 'Facebook Friends/Followers' },
  { key: 'TikTok', followersKey: 'TikTok Followers' },
  { key: 'Strava', followersKey: 'Strava Followers' },
];
const socialKeys = socialConfig.flatMap(s => [s.key, s.followersKey]);
const basicFields = ['Date','ID','First Name','Last Name','Email Address','Contact Number','Primary Store Location'];

const appDataDoc = doc(db, 'appData', 'applicants');
const scoreDoc = (appId: string) => doc(db, 'reviews', appId, 'scores', SESSION_ID);
const insiderDoc = (appId: string) => doc(db, 'insider', appId, 'responses', SESSION_ID);

const VERDICT_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  yes:    { label: 'Yes — I know them',      color: '#166534', bg: '#dcfce7' },
  no:     { label: 'No — would not recommend', color: '#991b1b', bg: '#fee2e2' },
  unsure: { label: 'Not sure',               color: '#92400e', bg: '#fef3c7' },
};

// ── APP ───────────────────────────────────────────────────────────────────────
export default function App() {
  const [authed, setAuthed] = useState(false);
  const [applicants, setApplicants] = useState<Applicant[] | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);

  // Blind review state
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [cityFilter, setCityFilter] = useState('All');
  const [unscoredOnly, setUnscoredOnly] = useState(false);
  const [myScores, setMyScores] = useState<{ [id: string]: { score: number; comment: string } }>({});
  const [allScores, setAllScores] = useState<{ [id: string]: { [sid: string]: ScoreEntry } }>({});
  const [commentDraft, setCommentDraft] = useState('');

  // Insider state
  const [myInsider, setMyInsider] = useState<{ [id: string]: InsiderEntry }>({});
  const [allInsider, setAllInsider] = useState<{ [id: string]: { [sid: string]: InsiderEntry } }>({});
  const [insiderDrafts, setInsiderDrafts] = useState<{ [id: string]: { verdict: string; note: string } }>({});

  // UI state
  const [activeTab, setActiveTab] = useState<'blind' | 'insider'>('blind');
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminTab, setAdminTab] = useState<'scores' | 'insider'>('scores');
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [expandedAdmin, setExpandedAdmin] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsubscribers = useRef<(() => void)[]>([]);

  // ── Init ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('admin') === '1') setIsAdmin(true);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, user => {
      if (user) setAuthed(true);
      else signInAnonymously(auth).catch(console.error);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authed) return;
    const unsub = onSnapshot(appDataDoc, snap => {
      if (snap.exists()) {
        const d = snap.data();
        setHeaders(d.headers || []);
        setApplicants(d.applicants || []);
      }
      setIsLoading(false);
    }, err => { console.error(err); setIsLoading(false); });
    return unsub;
  }, [authed]);

  // Load my blind scores
  useEffect(() => {
    if (!authed || !applicants) return;
    (async () => {
      const result: typeof myScores = {};
      await Promise.all(applicants.map(async a => {
        try {
          const snap = await getDoc(scoreDoc(a._id));
          if (snap.exists()) {
            const d = snap.data() as ScoreEntry;
            result[a._id] = { score: d.score, comment: d.comment || '' };
          }
        } catch {}
      }));
      setMyScores(result);
    })();
  }, [authed, applicants]);

  // Load my insider responses
  useEffect(() => {
    if (!authed || !applicants) return;
    (async () => {
      const result: typeof myInsider = {};
      const drafts: typeof insiderDrafts = {};
      await Promise.all(applicants.map(async a => {
        try {
          const snap = await getDoc(insiderDoc(a._id));
          if (snap.exists()) {
            const d = snap.data() as InsiderEntry;
            result[a._id] = d;
            drafts[a._id] = { verdict: d.verdict, note: d.note };
          }
        } catch {}
      }));
      setMyInsider(result);
      setInsiderDrafts(drafts);
    })();
  }, [authed, applicants]);

  // Subscribe all scores (admin only for composite)
  useEffect(() => {
    if (!authed || !applicants) return;
    unsubscribers.current.forEach(u => u());
    unsubscribers.current = [];
    const collectedScores: typeof allScores = {};
    const collectedInsider: typeof allInsider = {};

    applicants.forEach(a => {
      // Scores
      const u1 = onSnapshot(collection(db, 'reviews', a._id, 'scores'), snap => {
        const scores: { [sid: string]: ScoreEntry } = {};
        snap.forEach(d => { scores[d.id] = d.data() as ScoreEntry; });
        collectedScores[a._id] = scores;
        setAllScores({ ...collectedScores });
      });
      // Insider
      const u2 = onSnapshot(collection(db, 'insider', a._id, 'responses'), snap => {
        const responses: { [sid: string]: InsiderEntry } = {};
        snap.forEach(d => { responses[d.id] = d.data() as InsiderEntry; });
        collectedInsider[a._id] = responses;
        setAllInsider({ ...collectedInsider });
      });
      unsubscribers.current.push(u1, u2);
    });
    return () => unsubscribers.current.forEach(u => u());
  }, [authed, applicants]);

  // Reset comment draft when switching applicant
  useEffect(() => {
    if (currentApp) setCommentDraft(myScores[currentApp._id]?.comment || '');
  }, [selectedIndex]);

  // ── Computed ───────────────────────────────────────────────────────────────
  const filteredData = useMemo(() => {
    if (!applicants) return [];
    return applicants.filter(a => {
      const loc = (a['Primary Store Location'] || '').toLowerCase();
      const matchSearch = `applicant #${a._originalIndex + 1}`.includes(searchQuery.toLowerCase()) || loc.includes(searchQuery.toLowerCase());
      const matchCity = cityFilter === 'All' || a['Primary Store Location'] === cityFilter;
      const matchUnscored = unscoredOnly ? !myScores[a._id]?.score : true;
      return matchSearch && matchCity && matchUnscored;
    });
  }, [applicants, searchQuery, cityFilter, unscoredOnly, myScores]);

  const insiderSorted = useMemo(() => {
    if (!applicants) return [];
    return [...applicants].sort((a, b) => {
      const la = (a['Last Name'] || '').toLowerCase();
      const lb = (b['Last Name'] || '').toLowerCase();
      return la.localeCompare(lb);
    });
  }, [applicants]);

  const uniqueCities = useMemo(() => {
    if (!applicants) return [];
    return [...new Set(applicants.map(a => a['Primary Store Location']).filter(Boolean))].sort() as string[];
  }, [applicants]);

  const questionHeaders = useMemo(() =>
    headers.filter(h => !basicFields.includes(h) && !socialKeys.includes(h) && !['Primary Athletic Identity','Activites & Interest'].includes(h) && h !== ''),
    [headers]);

  const currentApp = filteredData[selectedIndex] || null;

  const getAvg = (appId: string): number | null => {
    const scores = allScores[appId];
    if (!scores) return null;
    const vals = Object.values(scores).map(s => s.score).filter(Boolean);
    if (!vals.length) return null;
    return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10;
  };
  const getCount = (appId: string) => Object.keys(allScores[appId] || {}).length;

  const scoredCount = applicants ? Object.keys(myScores).filter(id => myScores[id]?.score).length : 0;
  const totalCount = applicants?.length || 0;
  const progressPct = totalCount ? Math.round((scoredCount / totalCount) * 100) : 0;
  const insiderCount = applicants ? Object.keys(myInsider).filter(id => myInsider[id]?.verdict).length : 0;
  const myScore = currentApp ? myScores[currentApp._id]?.score || null : null;

  // ── Actions ────────────────────────────────────────────────────────────────
  const handleRate = (score: number) => {
    if (!currentApp) return;
    const appId = currentApp._id;
    const comment = commentDraft;
    setMyScores(prev => ({ ...prev, [appId]: { score, comment: prev[appId]?.comment || comment } }));
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      setIsSaving(true);
      await setDoc(scoreDoc(appId), {
        score, comment: myScores[appId]?.comment || comment,
        timestamp: new Date().toISOString(), sessionId: SESSION_ID,
      });
      setIsSaving(false);
    }, 500);
  };

  const handleSaveComment = async () => {
    if (!currentApp) return;
    const appId = currentApp._id;
    const score = myScores[appId]?.score || 0;
    setMyScores(prev => ({ ...prev, [appId]: { score, comment: commentDraft } }));
    setIsSaving(true);
    await setDoc(scoreDoc(appId), {
      score, comment: commentDraft,
      timestamp: new Date().toISOString(), sessionId: SESSION_ID,
    }, { merge: true });
    setIsSaving(false);
  };

  const handleInsiderSave = async (appId: string) => {
    const draft = insiderDrafts[appId];
    if (!draft?.verdict) return;
    const entry: InsiderEntry = {
      verdict: draft.verdict as InsiderEntry['verdict'],
      note: draft.note || '',
      timestamp: new Date().toISOString(),
    };
    setMyInsider(prev => ({ ...prev, [appId]: entry }));
    setIsSaving(true);
    await setDoc(insiderDoc(appId), { ...entry, sessionId: SESSION_ID });
    setIsSaving(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseCSV(text);
    if (parsed.length < 2) return;
    const hdrs = parsed[0].map(h => h.trim());
    const apps: Applicant[] = parsed.slice(1).filter(r => r.some(c => c.trim())).map((r, i) => {
      const obj: Applicant = { _id: `applicant_${i}`, _originalIndex: i };
      hdrs.forEach((h, idx) => { obj[h] = (r[idx] || '').trim(); });
      return obj;
    });
    setHeaders(hdrs);
    setApplicants(apps);
    await setDoc(appDataDoc, { headers: hdrs, applicants: apps, updatedAt: new Date().toISOString() });
  };

  // ── Shared styles ──────────────────────────────────────────────────────────
  const cardStyle: React.CSSProperties = {
    background: C.card, borderRadius: 16, padding: '1.75rem 2rem',
    marginBottom: 12, boxShadow: '0 1px 8px rgba(0,0,0,0.06)',
    border: `1px solid ${C.border}`,
  };
  const sectionLabelStyle: React.CSSProperties = {
    fontSize: 10, fontWeight: 800, letterSpacing: '0.22em',
    textTransform: 'uppercase', color: C.red,
    marginBottom: 12, paddingBottom: 10,
    borderBottom: `2px solid #fce8e8`,
  };

  // ── LOADING ────────────────────────────────────────────────────────────────
  if (!authed || isLoading) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.bg, fontFamily: FONT }}>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: 36, height: 36, border: `3px solid ${C.red}`, borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.7s linear infinite', margin: '0 auto 14px' }} />
          <p style={{ color: C.muted, fontSize: 13, margin: 0 }}>Connecting…</p>
        </div>
      </div>
    );
  }

  // ── UPLOAD ─────────────────────────────────────────────────────────────────
  if (!applicants) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.bg, fontFamily: FONT }}>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <div style={{ maxWidth: 440, width: '90%', background: C.white, borderRadius: 20, padding: '3rem 2.5rem', boxShadow: '0 8px 40px rgba(0,0,0,0.12)', textAlign: 'center' }}>
          <div style={{ width: 64, height: 64, background: '#fef0f0', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.5rem' }}>
            <Upload size={28} color={C.red} />
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: '0 0 10px', letterSpacing: '-0.5px' }}>Ambassador Review</h1>
          <p style={{ color: '#777', fontSize: 14, marginBottom: 28, lineHeight: 1.65 }}>
            Upload the applicant CSV to initialize the shared review dashboard. Only needs to be done once.
          </p>
          <input type="file" accept=".csv" ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileUpload} />
          <button
            onClick={() => fileInputRef.current?.click()}
            style={{ width: '100%', padding: '14px', background: C.black, color: C.white, border: 'none', borderRadius: 12, fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: FONT }}
            onMouseEnter={e => (e.currentTarget.style.background = C.red)}
            onMouseLeave={e => (e.currentTarget.style.background = C.black)}
          >Select CSV File</button>
          <p style={{ marginTop: 18, fontSize: 11, color: '#ccc' }}>
            Session: <code style={{ background: '#f5f5f5', padding: '2px 6px', borderRadius: 4, fontSize: 10 }}>{SESSION_ID}</code>
          </p>
        </div>
      </div>
    );
  }

  // ── ADMIN VIEW ─────────────────────────────────────────────────────────────
  if (isAdmin) {
    const sorted = [...applicants].sort((a, b) => (getAvg(b._id) ?? 0) - (getAvg(a._id) ?? 0));
    const reviewed = applicants.filter(a => getCount(a._id) > 0).length;
    const reviewerSet = new Set(Object.values(allScores).flatMap(s => Object.keys(s)));

    // Build stable reviewer ID map (session → "Reviewer N")
    const allReviewerIds = [...new Set([
      ...Object.values(allScores).flatMap(s => Object.keys(s)),
      ...Object.values(allInsider).flatMap(s => Object.keys(s)),
    ])];
    const reviewerLabel = (sid: string) => {
      const idx = allReviewerIds.indexOf(sid);
      return idx >= 0 ? `Reviewer ${idx + 1}` : sid.slice(0, 8);
    };

    return (
      <div style={{ minHeight: '100vh', background: C.bg, fontFamily: FONT, color: C.black }}>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}} * {box-sizing:border-box}`}</style>

        {/* Admin header */}
        <div style={{ background: C.black, color: C.white, padding: '1.5rem 2.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.25em', textTransform: 'uppercase', color: C.red, marginBottom: 4 }}>Ambassador Review · Admin</div>
            <h1 style={{ fontSize: 28, fontWeight: 800, margin: 0, letterSpacing: '-0.5px' }}>Committee Dashboard</h1>
          </div>
          <div style={{ display: 'flex', gap: 32 }}>
            {([['Applicants', totalCount], ['Reviewed', reviewed], ['Reviewers', reviewerSet.size]] as [string, number][]).map(([label, val]) => (
              <div key={label} style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 30, fontWeight: 800, lineHeight: 1, letterSpacing: '-1px' }}>{val}</div>
                <div style={{ fontSize: 10, color: '#666', textTransform: 'uppercase', letterSpacing: '0.12em', marginTop: 4, fontWeight: 600 }}>{label}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Admin tabs */}
        <div style={{ background: '#1a1a1a', padding: '0 2.5rem', display: 'flex', gap: 4 }}>
          {([['scores', 'Blind Review Results', BarChart3], ['insider', 'Inside Knowledge', Eye]] as const).map(([tab, label, Icon]) => (
            <button key={tab} onClick={() => setAdminTab(tab)}
              style={{ padding: '12px 20px', background: adminTab === tab ? C.bg : 'transparent', color: adminTab === tab ? C.black : '#666', border: 'none', borderRadius: '8px 8px 0 0', fontFamily: FONT, fontSize: 13, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>

        <div style={{ padding: '2rem 2.5rem' }}>

          {/* ── Admin: Blind Review Results ── */}
          {adminTab === 'scores' && (
            <table style={{ width: '100%', borderCollapse: 'collapse', background: C.white, borderRadius: 16, overflow: 'hidden', boxShadow: '0 2px 16px rgba(0,0,0,0.08)' }}>
              <thead>
                <tr style={{ background: '#f8f8f8', borderBottom: '2px solid #eee' }}>
                  {['Rank','Applicant','Location','Avg Score','Reviews','Distribution','Comments'].map(h => (
                    <th key={h} style={{ padding: '13px 18px', textAlign: ['Avg Score','Reviews'].includes(h) ? 'center' : 'left', fontSize: 10, letterSpacing: '0.15em', textTransform: 'uppercase', fontWeight: 700, color: '#999' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((a, rank) => {
                  const avg = getAvg(a._id);
                  const count = getCount(a._id);
                  const scores = Object.values(allScores[a._id] || {}).map(s => s.score).filter(Boolean);
                  const comments = Object.entries(allScores[a._id] || {}).filter(([, s]) => s.comment?.trim());
                  const isExpanded = expandedAdmin === a._id;
                  return (
                    <React.Fragment key={a._id}>
                      <tr style={{ borderBottom: isExpanded ? 'none' : '1px solid #f4f4f4', background: rank < 3 ? '#fffcfc' : C.white }}>
                        <td style={{ padding: '14px 18px' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, borderRadius: '50%', background: rank === 0 ? '#c9a227' : rank === 1 ? '#aaa' : rank === 2 ? '#b87333' : '#f0f0f0', color: rank < 3 ? C.white : '#999', fontSize: 13, fontWeight: 800 }}>{rank + 1}</span>
                        </td>
                        <td style={{ padding: '14px 18px', fontWeight: 700, fontSize: 15 }}>Applicant #{a._originalIndex + 1}</td>
                        <td style={{ padding: '14px 18px', color: '#888', fontSize: 13 }}>{a['Primary Store Location'] || '—'}</td>
                        <td style={{ padding: '14px 18px', textAlign: 'center' }}>
                          {avg !== null ? <span style={{ fontSize: 24, fontWeight: 800, color: avg >= 8 ? C.darkRed : C.black }}>{avg.toFixed(1)}</span> : <span style={{ color: '#ddd' }}>—</span>}
                        </td>
                        <td style={{ padding: '14px 18px', textAlign: 'center', color: '#aaa', fontSize: 13, fontWeight: 600 }}>{count}</td>
                        <td style={{ padding: '14px 18px' }}>
                          <div style={{ display: 'flex', gap: 3, alignItems: 'flex-end', height: 28 }}>
                            {[1,2,3,4,5,6,7,8,9,10].map(n => {
                              const cnt = scores.filter(s => s === n).length;
                              const h = cnt > 0 ? Math.max(4, (cnt / Math.max(count, 1)) * 28) : 2;
                              return <div key={n} title={`${n}: ${cnt}`} style={{ width: 11, height: h, background: cnt > 0 ? C.red : '#eee', borderRadius: 2, alignSelf: 'flex-end' }} />;
                            })}
                          </div>
                        </td>
                        <td style={{ padding: '14px 18px' }}>
                          {comments.length > 0 ? (
                            <button onClick={() => setExpandedAdmin(isExpanded ? null : a._id)}
                              style={{ padding: '5px 12px', background: isExpanded ? C.red : '#f0f0f0', color: isExpanded ? C.white : '#555', border: 'none', borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: FONT }}>
                              {comments.length} comment{comments.length !== 1 ? 's' : ''} {isExpanded ? '▲' : '▼'}
                            </button>
                          ) : <span style={{ color: '#ddd', fontSize: 12 }}>—</span>}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr style={{ borderBottom: '1px solid #f4f4f4', background: '#fafafa' }}>
                          <td colSpan={7} style={{ padding: '0 18px 16px 18px' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              {comments.map(([sid, s]) => (
                                <div key={sid} style={{ background: C.white, border: `1px solid ${C.border}`, borderLeft: `3px solid ${C.red}`, borderRadius: 8, padding: '10px 14px' }}>
                                  <div style={{ fontSize: 10, fontWeight: 800, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 4 }}>
                                    {reviewerLabel(sid)} · Score: {s.score}
                                  </div>
                                  <p style={{ margin: 0, fontSize: 13, color: '#333', lineHeight: 1.6, fontStyle: 'italic' }}>"{s.comment}"</p>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}

          {/* ── Admin: Inside Knowledge ── */}
          {adminTab === 'insider' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {insiderSorted.map(a => {
                const responses = Object.entries(allInsider[a._id] || {}).filter(([, r]) => r.verdict);
                const fullName = `${a['First Name'] || ''} ${a['Last Name'] || ''}`.trim();
                const isExpanded = expandedAdmin === `insider_${a._id}`;
                if (responses.length === 0) return null;
                return (
                  <div key={a._id} style={{ background: C.white, borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 6px rgba(0,0,0,0.06)', border: `1px solid ${C.border}` }}>
                    <button onClick={() => setExpandedAdmin(isExpanded ? null : `insider_${a._id}`)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 20px', background: 'none', border: 'none', cursor: 'pointer', fontFamily: FONT }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{ fontSize: 15, fontWeight: 700 }}>{fullName}</span>
                        <span style={{ fontSize: 11, color: C.muted }}>{a['Primary Store Location']}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        {/* Verdict summary pills */}
                        {(['yes','no','unsure'] as const).map(v => {
                          const cnt = responses.filter(([,r]) => r.verdict === v).length;
                          if (!cnt) return null;
                          const vc = VERDICT_LABELS[v];
                          return <span key={v} style={{ fontSize: 11, fontWeight: 700, background: vc.bg, color: vc.color, padding: '3px 10px', borderRadius: 20 }}>{v === 'yes' ? '✓' : v === 'no' ? '✗' : '?'} {cnt}</span>;
                        })}
                        <span style={{ fontSize: 12, color: C.muted }}>{isExpanded ? '▲' : '▼'}</span>
                      </div>
                    </button>
                    {isExpanded && (
                      <div style={{ padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 8, borderTop: `1px solid ${C.border}` }}>
                        {responses.map(([sid, r]) => {
                          const vc = VERDICT_LABELS[r.verdict] || { label: r.verdict, color: '#555', bg: '#f5f5f5' };
                          return (
                            <div key={sid} style={{ marginTop: 8, background: '#fafafa', border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: r.note ? 8 : 0 }}>
                                <span style={{ fontSize: 10, fontWeight: 800, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.1em' }}>{reviewerLabel(sid)}</span>
                                <span style={{ fontSize: 12, fontWeight: 700, background: vc.bg, color: vc.color, padding: '2px 10px', borderRadius: 20 }}>{vc.label}</span>
                              </div>
                              {r.note && <p style={{ margin: 0, fontSize: 13, color: '#333', lineHeight: 1.6, fontStyle: 'italic' }}>"{r.note}"</p>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {insiderSorted.every(a => !Object.values(allInsider[a._id] || {}).some(r => r.verdict)) && (
                <div style={{ textAlign: 'center', padding: '4rem', color: C.muted, fontSize: 14 }}>No insider responses submitted yet.</div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── REVIEWER VIEW ──────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', height: '100vh', background: C.bg, fontFamily: FONT, color: C.black, overflow: 'hidden' }}>
      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #333; border-radius: 2px; }
      `}</style>

      {/* ── SIDEBAR ─────────────────────────────────────────────────────── */}
      <aside style={{ width: 264, background: C.sidebar, display: 'flex', flexDirection: 'column', flexShrink: 0, boxShadow: '4px 0 24px rgba(0,0,0,0.2)' }}>

        {/* Brand */}
        <div style={{ padding: '18px 16px 14px', borderBottom: '1px solid #1e1e1e' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <div style={{ width: 8, height: 8, borderRadius: '50%', background: C.red, flexShrink: 0 }} />
            <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.22em', textTransform: 'uppercase', color: '#555' }}>Ambassador Review</span>
            {isSaving && <Loader2 size={11} style={{ marginLeft: 'auto', color: '#444', animation: 'spin 0.8s linear infinite' }} />}
          </div>

          {/* Tab switcher */}
          <div style={{ display: 'flex', background: '#1a1a1a', borderRadius: 10, padding: 3, marginBottom: 14, gap: 3 }}>
            {([['blind', 'Blind Review', Search], ['insider', 'Know Them?', Users]] as const).map(([tab, label, Icon]) => (
              <button key={tab} onClick={() => setActiveTab(tab)}
                style={{ flex: 1, padding: '7px 4px', background: activeTab === tab ? C.white : 'transparent', color: activeTab === tab ? C.black : '#555', border: 'none', borderRadius: 7, fontFamily: FONT, fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                <Icon size={11} /> {label}
              </button>
            ))}
          </div>

          {/* Progress */}
          {activeTab === 'blind' && (
            <>
              <div style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontSize: 11, color: '#555', fontWeight: 600 }}>Blind review progress</span>
                  <span style={{ fontSize: 11, fontWeight: 800, color: scoredCount === totalCount ? '#4caf50' : '#888' }}>{scoredCount}/{totalCount}</span>
                </div>
                <div style={{ height: 3, background: '#222', borderRadius: 2, overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${progressPct}%`, background: progressPct === 100 ? '#4caf50' : C.red, borderRadius: 2, transition: 'width 0.4s ease' }} />
                </div>
              </div>
              <div style={{ position: 'relative', marginBottom: 8 }}>
                <Search size={12} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#444' }} />
                <input type="text" placeholder="Search…" value={searchQuery}
                  onChange={e => { setSearchQuery(e.target.value); setSelectedIndex(0); }}
                  style={{ width: '100%', padding: '8px 8px 8px 28px', border: '1px solid #222', borderRadius: 8, fontSize: 13, background: '#181818', color: C.white, fontFamily: FONT, outline: 'none' }} />
              </div>
              <select value={cityFilter} onChange={e => { setCityFilter(e.target.value); setSelectedIndex(0); }}
                style={{ width: '100%', padding: '8px 10px', border: '1px solid #222', borderRadius: 8, fontSize: 13, background: '#181818', color: C.white, marginBottom: 8, fontFamily: FONT, outline: 'none' }}>
                <option value="All">All locations</option>
                {uniqueCities.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <button onClick={() => { setUnscoredOnly(!unscoredOnly); setSelectedIndex(0); }}
                style={{ width: '100%', padding: '8px', border: `1px solid ${unscoredOnly ? C.red : '#222'}`, borderRadius: 8, fontSize: 10, fontWeight: 800, background: unscoredOnly ? '#1a0000' : '#181818', color: unscoredOnly ? C.red : '#444', cursor: 'pointer', fontFamily: FONT, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                <Filter size={11} /> {unscoredOnly ? 'Unscored only ✓' : 'Show unscored only'}
              </button>
            </>
          )}

          {activeTab === 'insider' && (
            <div style={{ marginBottom: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 11, color: '#555', fontWeight: 600 }}>Insider responses</span>
                <span style={{ fontSize: 11, fontWeight: 800, color: '#888' }}>{insiderCount} submitted</span>
              </div>
              <p style={{ fontSize: 11, color: '#444', lineHeight: 1.5, margin: 0 }}>
                Share your perspective on applicants you personally know. Sorted A–Z by last name.
              </p>
            </div>
          )}
        </div>

        {/* List */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '8px' }}>
          {activeTab === 'blind' && filteredData.map((a, idx) => {
            const my = myScores[a._id]?.score;
            const sel = idx === selectedIndex;
            return (
              <button key={a._id} onClick={() => setSelectedIndex(idx)}
                style={{ width: '100%', textAlign: 'left', padding: '10px 12px', marginBottom: 2, background: sel ? '#1c0000' : 'transparent', border: `1px solid ${sel ? C.darkRed : 'transparent'}`, borderRadius: 10, cursor: 'pointer', fontFamily: FONT }}
                onMouseEnter={e => { if (!sel) e.currentTarget.style.background = '#181818'; }}
                onMouseLeave={e => { if (!sel) e.currentTarget.style.background = 'transparent'; }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: sel ? C.red : '#bbb' }}>#{a._originalIndex + 1}</span>
                  {my ? <span style={{ fontSize: 10, background: C.white, color: C.black, padding: '2px 7px', borderRadius: 20, fontWeight: 800 }}>{my}</span> : null}
                </div>
                <div style={{ fontSize: 10, color: '#444', display: 'flex', alignItems: 'center', gap: 3, textTransform: 'uppercase', letterSpacing: '0.07em', fontWeight: 700 }}>
                  <MapPin size={9} color={C.red} /> {a['Primary Store Location'] || 'No location'}
                </div>
              </button>
            );
          })}

          {activeTab === 'insider' && insiderSorted.map(a => {
            const fullName = `${a['First Name'] || ''} ${a['Last Name'] || ''}`.trim();
            const saved = myInsider[a._id];
            return (
              <div key={a._id} style={{ marginBottom: 2, padding: '10px 12px', background: saved?.verdict ? '#0a1a0a' : 'transparent', border: `1px solid ${saved?.verdict ? '#1a3a1a' : 'transparent'}`, borderRadius: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: saved?.verdict ? '#4caf50' : '#bbb' }}>{fullName || `Applicant #${a._originalIndex + 1}`}</span>
                  {saved?.verdict && (
                    <span style={{ fontSize: 9, fontWeight: 800, background: VERDICT_LABELS[saved.verdict]?.bg, color: VERDICT_LABELS[saved.verdict]?.color, padding: '2px 6px', borderRadius: 20 }}>
                      {saved.verdict === 'yes' ? '✓' : saved.verdict === 'no' ? '✗' : '?'}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 10, color: '#444', marginTop: 2, textTransform: 'uppercase', letterSpacing: '0.07em', fontWeight: 700 }}>
                  {a['Primary Store Location'] || ''}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div style={{ padding: '12px 14px', borderTop: '1px solid #1a1a1a' }}>
          <button onClick={() => setIsAdmin(true)}
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, fontWeight: 800, color: '#444', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: FONT, textTransform: 'uppercase', letterSpacing: '0.1em' }}
            onMouseEnter={e => (e.currentTarget.style.color = C.red)}
            onMouseLeave={e => (e.currentTarget.style.color = '#444')}>
            <BarChart3 size={12} /> Committee Results
          </button>
        </div>
      </aside>

      {/* ── MAIN CONTENT ────────────────────────────────────────────────── */}
      <main style={{ flex: 1, overflowY: 'auto', padding: '2rem 2.5rem' }}>

        {/* ── BLIND REVIEW TAB ── */}
        {activeTab === 'blind' && (
          !currentApp ? (
            <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#bbb' }}>
              <p>No applicants match your filters.</p>
            </div>
          ) : (
            <div style={{ maxWidth: 800, margin: '0 auto' }}>
              {/* Nav */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.15em', textTransform: 'uppercase', color: '#999' }}>
                  {selectedIndex + 1} of {filteredData.length} applicants
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setSelectedIndex(Math.max(0, selectedIndex - 1))} disabled={selectedIndex === 0}
                    style={{ padding: '8px 16px', border: '1.5px solid #ddd', borderRadius: 10, background: C.white, cursor: selectedIndex === 0 ? 'not-allowed' : 'pointer', opacity: selectedIndex === 0 ? 0.3 : 1, display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 700, fontFamily: FONT }}>
                    <ChevronLeft size={14} /> Prev
                  </button>
                  <button onClick={() => setSelectedIndex(Math.min(filteredData.length - 1, selectedIndex + 1))} disabled={selectedIndex === filteredData.length - 1}
                    style={{ padding: '8px 16px', border: '1.5px solid #ddd', borderRadius: 10, background: C.white, cursor: selectedIndex === filteredData.length - 1 ? 'not-allowed' : 'pointer', opacity: selectedIndex === filteredData.length - 1 ? 0.3 : 1, display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 700, fontFamily: FONT }}>
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              {/* Header card */}
              <div style={{ ...cardStyle, padding: '2.25rem 2.5rem', borderRadius: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.25em', textTransform: 'uppercase', color: C.red, marginBottom: 10 }}>Ambassador Selection 2025</div>
                    <h1 style={{ fontSize: 44, fontWeight: 800, margin: '0 0 16px', letterSpacing: '-1.5px', lineHeight: 1 }}>Applicant #{currentApp._originalIndex + 1}</h1>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {currentApp['Primary Store Location'] && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 5, background: '#f5f5f5', padding: '6px 14px', borderRadius: 30, fontSize: 11, fontWeight: 700, color: '#444', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                          <MapPin size={11} color={C.red} /> {currentApp['Primary Store Location']}
                        </span>
                      )}
                      {currentApp['Primary Athletic Identity'] && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 5, background: '#f5f5f5', padding: '6px 14px', borderRadius: 30, fontSize: 11, fontWeight: 700, color: '#444', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                          <Trophy size={11} color={C.red} /> {currentApp['Primary Athletic Identity']}
                        </span>
                      )}
                    </div>
                  </div>
                  {/* No composite score shown to reviewers */}
                  <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 24 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.18em', textTransform: 'uppercase', color: '#ccc', marginBottom: 8 }}>Your Score</div>
                    <div style={{ fontSize: 60, fontWeight: 800, lineHeight: 1, letterSpacing: '-3px', color: myScore ? C.darkRed : '#ddd' }}>
                      {myScore ?? '—'}
                    </div>
                  </div>
                </div>

                {/* Score buttons */}
                <div style={{ background: '#f8f8f8', borderRadius: 14, padding: '1.25rem 1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.18em', textTransform: 'uppercase', color: '#999' }}>Rate this application (1–10)</span>
                    {myScore && <span style={{ fontSize: 12, fontWeight: 700, color: '#4caf50', display: 'flex', alignItems: 'center', gap: 4 }}><CheckCircle size={13} /> Saved</span>}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 6 }}>
                    {[1,2,3,4,5,6,7,8,9,10].map(n => (
                      <button key={n} onClick={() => handleRate(n)}
                        style={{ height: 50, borderRadius: 10, border: myScore === n ? 'none' : '1.5px solid #e8e8e8', cursor: 'pointer', fontSize: 17, fontWeight: 800, fontFamily: FONT, background: myScore === n ? C.red : C.white, color: myScore === n ? C.white : '#888', boxShadow: myScore === n ? `0 4px 14px rgba(185,8,8,0.4)` : '0 1px 3px rgba(0,0,0,0.05)', transform: myScore === n ? 'scale(1.1)' : 'scale(1)', transition: 'all 0.15s' }}
                        onMouseEnter={e => { if (myScore !== n) { e.currentTarget.style.background = '#f0f0f0'; e.currentTarget.style.color = C.black; } }}
                        onMouseLeave={e => { if (myScore !== n) { e.currentTarget.style.background = C.white; e.currentTarget.style.color = '#888'; } }}
                      >{n}</button>
                    ))}
                  </div>

                  {/* Always-visible comment box */}
                  <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #eee' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                      <MessageSquare size={13} color={C.muted} />
                      <span style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.1em' }}>Your notes (optional — only visible to admin)</span>
                    </div>
                    <textarea
                      value={commentDraft}
                      onChange={e => setCommentDraft(e.target.value)}
                      onBlur={handleSaveComment}
                      placeholder="Add any notes for the committee…"
                      rows={3}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e8e8e8', borderRadius: 10, fontSize: 14, fontFamily: FONT, resize: 'vertical', outline: 'none', background: C.white }}
                    />
                    <div style={{ fontSize: 11, color: '#bbb', marginTop: 4 }}>Auto-saves when you click away.</div>
                  </div>
                </div>
              </div>

              {/* Social stats */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
                {socialConfig.map(s => (
                  <div key={s.key} style={{ ...cardStyle, padding: '16px', textAlign: 'center', marginBottom: 0 }}>
                    <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.2em', textTransform: 'uppercase', color: '#ccc', marginBottom: 6 }}>{s.key}</div>
                    <div style={{ fontSize: 20, fontWeight: 800 }}>{currentApp[s.followersKey] || '—'}</div>
                  </div>
                ))}
              </div>

              {/* Activities */}
              {currentApp['Activites & Interest'] && (
                <div style={cardStyle}>
                  <div style={sectionLabelStyle}>Activities & Profile</div>
                  <p style={{ margin: 0, lineHeight: 1.8, color: '#333', fontSize: 15 }}>{currentApp['Activites & Interest']}</p>
                </div>
              )}

              {/* Questions */}
              {questionHeaders.map((q, i) => currentApp[q] ? (
                <div key={i} style={cardStyle}>
                  <div style={sectionLabelStyle}>{q}</div>
                  <p style={{ margin: 0, lineHeight: 1.8, color: '#333', fontSize: 15, whiteSpace: 'pre-wrap' }}>{currentApp[q]}</p>
                </div>
              ) : null)}
            </div>
          )
        )}

        {/* ── INSIDER KNOWLEDGE TAB ── */}
        {activeTab === 'insider' && (
          <div style={{ maxWidth: 800, margin: '0 auto' }}>
            <div style={{ marginBottom: 24 }}>
              <h2 style={{ fontSize: 28, fontWeight: 800, margin: '0 0 8px', letterSpacing: '-0.5px' }}>Inside Knowledge</h2>
              <p style={{ color: '#777', fontSize: 14, margin: 0, lineHeight: 1.6 }}>
                Do you personally know any of these applicants? Share your perspective below. Your responses are only visible to the admin — not other reviewers. Skip anyone you don't know.
              </p>
            </div>

            {insiderSorted.map(a => {
              const fullName = `${a['First Name'] || ''} ${a['Last Name'] || ''}`.trim();
              const draft = insiderDrafts[a._id] || { verdict: '', note: '' };
              const saved = myInsider[a._id];
              const isSaved = !!saved?.verdict;

              return (
                <div key={a._id} style={{ ...cardStyle, borderLeft: isSaved ? `4px solid ${VERDICT_LABELS[saved.verdict]?.color || C.red}` : `4px solid transparent` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
                    <div>
                      <h3 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 4px', letterSpacing: '-0.3px' }}>{fullName}</h3>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {a['Primary Store Location'] && (
                          <span style={{ fontSize: 11, color: C.muted, display: 'flex', alignItems: 'center', gap: 3 }}>
                            <MapPin size={10} color={C.red} /> {a['Primary Store Location']}
                          </span>
                        )}
                        {a['Primary Athletic Identity'] && (
                          <span style={{ fontSize: 11, color: C.muted, display: 'flex', alignItems: 'center', gap: 3 }}>
                            <Trophy size={10} color={C.red} /> {a['Primary Athletic Identity']}
                          </span>
                        )}
                      </div>
                    </div>
                    {isSaved && (
                      <span style={{ fontSize: 12, fontWeight: 700, background: VERDICT_LABELS[saved.verdict]?.bg, color: VERDICT_LABELS[saved.verdict]?.color, padding: '4px 12px', borderRadius: 20, flexShrink: 0 }}>
                        ✓ Saved
                      </span>
                    )}
                  </div>

                  {/* Verdict selector */}
                  <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                    {(['yes', 'no', 'unsure'] as const).map(v => {
                      const vc = VERDICT_LABELS[v];
                      const isSelected = draft.verdict === v;
                      return (
                        <button key={v} onClick={() => setInsiderDrafts(prev => ({ ...prev, [a._id]: { ...draft, verdict: v } }))}
                          style={{ padding: '8px 16px', border: `2px solid ${isSelected ? vc.color : '#e8e8e8'}`, borderRadius: 10, background: isSelected ? vc.bg : C.white, color: isSelected ? vc.color : '#888', fontFamily: FONT, fontSize: 13, fontWeight: 700, cursor: 'pointer', transition: 'all 0.15s' }}>
                          {v === 'yes' ? '✓ Yes — recommend' : v === 'no' ? '✗ No — would not recommend' : '? Not sure'}
                        </button>
                      );
                    })}
                  </div>

                  {/* Note */}
                  <textarea
                    value={draft.note}
                    onChange={e => setInsiderDrafts(prev => ({ ...prev, [a._id]: { ...draft, note: e.target.value } }))}
                    placeholder="Add context or notes about this person (optional)…"
                    rows={2}
                    style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e8e8e8', borderRadius: 10, fontSize: 14, fontFamily: FONT, resize: 'vertical', outline: 'none', marginBottom: 10 }}
                  />

                  {/* Save button */}
                  {draft.verdict && (
                    <button onClick={() => handleInsiderSave(a._id)}
                      style={{ padding: '9px 22px', background: isSaved ? '#f0f0f0' : C.black, color: isSaved ? '#555' : C.white, border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: FONT, transition: 'all 0.15s' }}
                      onMouseEnter={e => { if (!isSaved) e.currentTarget.style.background = C.red; }}
                      onMouseLeave={e => { if (!isSaved) e.currentTarget.style.background = C.black; }}>
                      {isSaved ? '✓ Saved — click to update' : 'Save response'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}