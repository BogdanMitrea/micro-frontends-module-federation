import { useCallback, useEffect, useState } from 'react';
import CatAvatar from './CatAvatar.jsx';
import './styles.js';

const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
const toast = (title, body, kind = 'info') => emit('cat:toast', { title, body, kind });
const HOME = { apartment: 'Apartment', house: 'House', 'house-with-garden': 'House with garden', farm: 'Farm' };
const COLORS = ['brown', 'cream', 'ginger', 'black', 'white', 'grey'];

/** Re-runs `fn` whenever the server pushes a notification whose type starts with one of `prefixes`. */
function useLiveRefresh(fn, prefixes) {
  useEffect(() => {
    const on = (e) => prefixes.some((p) => e.detail.type.startsWith(p)) && fn();
    window.addEventListener('cat:notification', on);
    return () => window.removeEventListener('cat:notification', on);
  }, [fn]); // eslint-disable-line react-hooks/exhaustive-deps
}

export default function ShelterApp({ api, user }) {
  const [tab, setTab] = useState('applications');
  if (user?.role !== 'staff') return <div className="sh-empty">Access restricted to shelter staff.</div>;

  return (
    <div className="sh">
      <div className="sh-head">
        <div>
          <h1>Shelter dashboard</h1>
          <p>Review adoption applications, manage the cat catalog and monitor adoption statistics.</p>
        </div>
        <div className="sh-tabs">
          {[['applications', 'Applications'], ['cats', 'Cats'], ['insights', 'Insights']].map(([key, label]) => (
            <button key={key} className={tab === key ? 'sh-tab sh-tab--active' : 'sh-tab'} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>
      </div>
      {tab === 'applications' && <Applications api={api} />}
      {tab === 'cats' && <Cats api={api} />}
      {tab === 'insights' && <Insights api={api} />}
    </div>
  );
}

// ---------------------------------------------------------------- applications

function Applications({ api }) {
  const [status, setStatus] = useState('pending');
  const [apps, setApps] = useState(null);
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => api(`/api/adoptions/?status=${status}`).then(setApps).catch((e) => toast('Could not load applications', e.message, 'error')), [api, status]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, ['adoption.']);

  const decide = async (app, decision) => {
    setBusy(app.id);
    try {
      await api(`/api/adoptions/${app.id}`, { method: 'PATCH', body: { decision, note: notes[app.id] || undefined } });
      toast(decision === 'approved' ? 'Application approved' : 'Application rejected', `${app.applicant.name} has been notified about ${app.catName}.`, decision === 'approved' ? 'success' : 'info');
      load();
    } catch (err) {
      toast('Could not save decision', err.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section>
      <div className="sh-toolbar">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="pending">Pending review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="all">All</option>
        </select>
        <span className="sh-count">{apps?.length ?? '…'} application(s)</span>
      </div>
      {apps?.length === 0 && <div className="sh-empty">No applications in this category.</div>}
      <div className="sh-apps">
        {apps?.map((app) => (
          <article key={app.id} className="sh-app">
            <div className="sh-app__head">
              <div>
                <b>{app.applicant.name}</b> wants to adopt <b>{app.catName}</b>
                <div className="sh-muted">{app.applicant.email} · {new Date(app.createdAt).toLocaleString()}</div>
              </div>
              <span className={`sh-pill sh-pill--${app.status}`}>{app.status}</span>
            </div>
            <p className="sh-app__msg">"{app.message}"</p>
            <div className="sh-muted">Home: {HOME[app.homeType]} · {app.hasOtherPets ? 'has other pets' : 'no other pets'}</div>
            {app.reviewNote && <div className="sh-note">Note: {app.reviewNote}</div>}
            {app.status === 'pending' && (
              <div className="sh-app__actions">
                <input placeholder="Optional note for the applicant" value={notes[app.id] ?? ''} onChange={(e) => setNotes({ ...notes, [app.id]: e.target.value })} />
                <button className="btn btn--ghost" disabled={busy === app.id} onClick={() => decide(app, 'rejected')}>Reject</button>
                <button className="btn sh-approve" disabled={busy === app.id} onClick={() => decide(app, 'approved')}>Approve</button>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- cats

const readFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

const EMPTY = { name: '', breed: '', ageMonths: 12, sex: 'female', color: 'ginger', tags: '', description: '', image: null };

function Cats({ api }) {
  const [cats, setCats] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api('/api/cats/?status=all').then((d) => setCats(d.cats)).catch(() => {}), [api]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh(load, ['cat.']);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) return toast('Photo too large', 'Please pick an image under 8 MB.', 'error');
    setForm({ ...form, image: await readFile(file) });
  };

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cat = await api('/api/cats/', {
        method: 'POST',
        body: { ...form, ageMonths: Number(form.ageMonths), tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean), image: form.image ?? undefined },
      });
      toast(`${cat.name} added to the catalog`, cat.warning ?? (form.image ? 'Photo processed by the image-processor function.' : 'Subscribers have been notified.'), cat.warning ? 'warn' : 'success');
      setForm(EMPTY);
      e.target.reset();
      load();
    } catch (err) {
      toast('Could not save cat', err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const changePhoto = async (cat, file) => {
    if (!file) return;
    try {
      await api(`/api/cats/${cat.id}/photo`, { method: 'PUT', body: { image: await readFile(file) } });
      toast('Photo updated', cat.name, 'success');
      load();
    } catch (err) {
      toast('Photo upload failed', err.message, 'error');
    }
  };

  const remove = async (cat) => {
    if (!confirm(`Remove ${cat.name} from the catalog?`)) return;
    try {
      await api(`/api/cats/${cat.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      toast('Could not remove cat', err.message, 'error');
    }
  };

  return (
    <div className="sh-cats">
      <form className="sh-form" onSubmit={submit}>
        <h2>Add a cat</h2>
        <label className="sh-photo">
          {form.image ? <img src={form.image} alt="preview" /> : <span>Add a photo</span>}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={pickPhoto} hidden />
        </label>
        <label className="field"><span>Name</span><input required maxLength={40} value={form.name} onChange={set('name')} /></label>
        <label className="field"><span>Breed</span><input required minLength={2} maxLength={40} value={form.breed} onChange={set('breed')} placeholder="e.g. Tabby" /></label>
        <div className="sh-row">
          <label className="field"><span>Age (months)</span><input type="number" min={0} max={300} required value={form.ageMonths} onChange={set('ageMonths')} /></label>
          <label className="field"><span>Sex</span>
            <select value={form.sex} onChange={set('sex')}><option value="female">Female</option><option value="male">Male</option></select>
          </label>
          <label className="field"><span>Fur</span>
            <select value={form.color} onChange={set('color')}>{COLORS.map((c) => <option key={c}>{c}</option>)}</select>
          </label>
        </div>
        <label className="field"><span>Personality tags (comma separated)</span><input value={form.tags} onChange={set('tags')} placeholder="playful, lap cat" /></label>
        <label className="field"><span>Description</span><textarea rows={3} value={form.description} onChange={set('description')} /></label>
        <button className="btn btn--block" disabled={saving}>{saving ? 'Saving…' : 'Add to catalog'}</button>
      </form>

      <div className="sh-catlist">
        {cats.map((cat) => (
          <div key={cat.id} className="sh-cat">
            <div className="sh-cat__pic">{cat.thumbnailUrl ? <img src={cat.thumbnailUrl} alt={cat.name} /> : <CatAvatar color={cat.color} />}</div>
            <div className="sh-cat__info">
              <b>{cat.name}</b>
              <span className="sh-muted">{cat.breed} · {cat.ageMonths} mo</span>
              <span className={`sh-pill sh-pill--${cat.status}`}>{cat.status}</span>
            </div>
            <div className="sh-cat__actions">
              <label className="btn btn--ghost" title="Upload a new photo">
                Photo<input type="file" accept="image/*" hidden onChange={(e) => changePhoto(cat, e.target.files?.[0])} />
              </label>
              <button className="btn btn--ghost" title="Remove" onClick={() => remove(cat)}>Remove</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- insights (stats-service, built from Kafka)

function Insights({ api }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api('/api/stats/').then((s) => { setStats(s); setError(null); }).catch((e) => setError(e.message)), [api]);
  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);
  useLiveRefresh(load, ['cat.', 'adoption.']);

  if (error) return <div className="form-error">{error}</div>;
  if (!stats) return <div className="sh-empty">Loading statistics…</div>;

  const t = stats.totals;
  const maxBreed = Math.max(1, ...stats.breeds.map((b) => b.count));
  const maxDay = Math.max(1, ...stats.last7Days.map((d) => d.views + d.applications));
  const hours = stats.avgHoursToAdoption;

  return (
    <div className="sh-insights">
      <div className="sh-tiles">
        <Tile label="Available now" value={t.available} />
        <Tile label="Adopted" value={t.adopted} />
        <Tile label="Applications" value={t.applications} />
        <Tile label="Profile views" value={t.views} />
        <Tile label="Approval rate" value={stats.approvalRate == null ? '–' : `${Math.round(stats.approvalRate * 100)}%`} />
        <Tile label="Avg. time to adoption" value={hours == null ? '–' : hours < 24 ? `${hours.toFixed(1)} h` : `${(hours / 24).toFixed(1)} d`} />
      </div>

      <div className="sh-panels">
        <div className="sh-panel">
          <h3>Breeds listed</h3>
          {stats.breeds.map((b) => (
            <div key={b.breed} className="sh-bar">
              <span>{b.breed}</span>
              <div className="sh-bar__track"><div className="sh-bar__fill" style={{ width: `${(b.count / maxBreed) * 100}%` }} /></div>
              <b>{b.count}</b>
            </div>
          ))}
        </div>
        <div className="sh-panel">
          <h3>Most viewed</h3>
          <Ranking rows={stats.mostViewed} unit="views" />
          <h3>Most wanted</h3>
          <Ranking rows={stats.mostWanted} unit="applications" />
        </div>
        <div className="sh-panel">
          <h3>Last 7 days</h3>
          <div className="sh-days">
            {stats.last7Days.map((d) => (
              <div key={d.date} className="sh-day" title={`${d.views} views, ${d.applications} applications, ${d.adoptions} adoptions`}>
                <div className="sh-day__bars">
                  <div className="sh-day__views" style={{ height: `${(d.views / maxDay) * 100}%` }} />
                  <div className="sh-day__apps" style={{ height: `${(d.applications / maxDay) * 100}%` }} />
                </div>
                <span>{new Date(d.date).toLocaleDateString(undefined, { weekday: 'short' })}</span>
              </div>
            ))}
          </div>
          <div className="sh-legend"><i className="sh-day__views" /> views <i className="sh-day__apps" /> applications</div>
        </div>
      </div>
      <p className="sh-muted sh-foot">Computed by stats-service from the <code>cat-events</code> and <code>adoption-events</code> Kafka topics.</p>
    </div>
  );
}

const Tile = ({ label, value }) => (
  <div className="sh-tile"><b>{value}</b><span>{label}</span></div>
);

const Ranking = ({ rows, unit }) => (
  rows.length === 0
    ? <div className="sh-muted">No data yet</div>
    : <ol className="sh-rank">{rows.map((r) => <li key={r.catId}><span>{r.name}</span><b>{r.count} {unit}</b></li>)}</ol>
);
