import { useCallback, useEffect, useState } from 'react';
import CatAvatar from './CatAvatar.jsx';
import './styles.js';

const HOME_TYPES = [
  ['apartment', 'Apartment'],
  ['house', 'House'],
  ['house-with-garden', 'House with garden'],
  ['farm', 'Farm / countryside'],
];

const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));
const age = (m) => (m < 12 ? `${m} month${m === 1 ? '' : 's'}` : `${Math.floor(m / 12)} year${m >= 24 ? 's' : ''}`);

function CatPicture({ cat, large }) {
  const src = large ? cat.photoUrl : cat.thumbnailUrl;
  return src ? <img src={src} alt={cat.name} loading="lazy" /> : <CatAvatar color={cat.color} />;
}

export default function BrowseApp({ api, user }) {
  const [cats, setCats] = useState([]);
  const [breeds, setBreeds] = useState([]);
  const [filters, setFilters] = useState({ q: '', breed: '', sex: '', status: 'available' });
  const [servedBy, setServedBy] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
      const data = await api(`/api/cats/?${qs}`);
      setCats(data.cats);
      setServedBy(data.servedBy);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [api, filters]);

  useEffect(() => {
    const t = setTimeout(load, 200); // debounce typing in the search box
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    api('/api/cats/breeds').then(setBreeds).catch(() => {});
  }, [api]);

  // Server push: a cat was listed or adopted somewhere -> refresh the gallery.
  useEffect(() => {
    const onNotification = (e) => e.detail.type.startsWith('cat.') && load();
    window.addEventListener('cat:notification', onNotification);
    return () => window.removeEventListener('cat:notification', onNotification);
  }, [load]);

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="br">
      <section className="br-hero">
        <div>
          <h1>Cats available for adoption</h1>
          <p>Browse the cats currently in the shelter's care and submit an adoption application.</p>
        </div>
        <div className="br-hero__count">
          <b>{cats.filter((c) => c.status === 'available').length}</b>
          <span>available now</span>
        </div>
      </section>

      <div className="br-filters">
        <input className="br-search" placeholder="Search by name, personality…" value={filters.q} onChange={set('q')} />
        <select value={filters.breed} onChange={set('breed')}>
          <option value="">All breeds</option>
          {breeds.map((b) => <option key={b}>{b}</option>)}
        </select>
        <select value={filters.sex} onChange={set('sex')}>
          <option value="">Any sex</option>
          <option value="female">Female</option>
          <option value="male">Male</option>
        </select>
        <select value={filters.status} onChange={set('status')}>
          <option value="available">Available</option>
          <option value="adopted">Adopted</option>
          <option value="all">All cats</option>
        </select>
      </div>

      {servedBy && <div className="br-meta">catalog served by replica <code>{servedBy}</code></div>}
      {error && <div className="br-error">Could not load cats: {error}</div>}
      {loading && <div className="br-empty">Loading cats…</div>}
      {!loading && !error && cats.length === 0 && <div className="br-empty">No cats match the selected filters.</div>}

      <div className="br-grid">
        {cats.map((cat) => (
          <button key={cat.id} className="br-card" onClick={() => setSelectedId(cat.id)}>
            <div className="br-card__pic">
              <CatPicture cat={cat} />
              {cat.status === 'adopted' && <span className="br-ribbon">Adopted</span>}
            </div>
            <div className="br-card__body">
              <div className="br-card__title">
                <b>{cat.name}</b>
                <span className={`br-sex br-sex--${cat.sex}`}>{cat.sex === 'female' ? '♀' : '♂'}</span>
              </div>
              <div className="br-card__sub">{cat.breed} · {age(cat.ageMonths)}</div>
              <div className="br-tags">{cat.tags.map((t) => <span key={t}>{t}</span>)}</div>
            </div>
          </button>
        ))}
      </div>

      {selectedId && <CatDetail id={selectedId} api={api} user={user} onClose={() => setSelectedId(null)} />}
    </div>
  );
}

function CatDetail({ id, api, user, onClose }) {
  const [cat, setCat] = useState(null);
  const [form, setForm] = useState({ message: '', homeType: 'apartment', hasOtherPets: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    api(`/api/cats/${id}`).then(setCat).catch((e) => setError(e.message));
  }, [api, id]);

  const apply = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/adoptions/', { method: 'POST', body: { catId: id, ...form } });
      emit('cat:toast', { title: 'Application submitted', body: `You will be notified once staff have reviewed your application for ${cat.name}.`, kind: 'success' });
      emit('cat:navigate', { route: 'applications' });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="br-modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="br-detail">
        <button className="br-close" onClick={onClose} aria-label="Close">×</button>
        {!cat && !error && <div className="br-empty">Loading…</div>}
        {cat && (
          <>
            <div className="br-detail__pic"><CatPicture cat={cat} large /></div>
            <div className="br-detail__body">
              <h2>{cat.name} <span className={`br-sex br-sex--${cat.sex}`}>{cat.sex === 'female' ? '♀' : '♂'}</span></h2>
              <div className="br-card__sub">{cat.breed} · {age(cat.ageMonths)} · {cat.color}</div>
              <div className="br-tags">{cat.tags.map((t) => <span key={t}>{t}</span>)}</div>
              <p className="br-desc">{cat.description}</p>

              {cat.status === 'adopted' && <div className="br-note">{cat.name} has already been adopted.</div>}
              {cat.status === 'available' && !user && (
                <div className="br-note">
                  Sign in with an adopter account to apply for {cat.name}.
                  <button className="btn" onClick={() => emit('cat:login-required')}>Log in</button>
                </div>
              )}
              {cat.status === 'available' && user?.role === 'staff' && (
                <div className="br-note">Staff accounts cannot submit applications. Applications are managed from the shelter dashboard.</div>
              )}
              {cat.status === 'available' && user?.role === 'adopter' && (
                <form className="br-apply" onSubmit={apply}>
                  <h3>Apply to adopt {cat.name}</h3>
                  <label className="field">
                    <span>Tell us about your household and why you would like to adopt {cat.name}</span>
                    <textarea rows={3} required minLength={10} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
                  </label>
                  <div className="br-apply__row">
                    <label className="field">
                      <span>Home</span>
                      <select value={form.homeType} onChange={(e) => setForm({ ...form, homeType: e.target.value })}>
                        {HOME_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </label>
                    <label className="br-check">
                      <input type="checkbox" checked={form.hasOtherPets} onChange={(e) => setForm({ ...form, hasOtherPets: e.target.checked })} />
                      I have other pets
                    </label>
                  </div>
                  <button className="btn btn--block" disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</button>
                </form>
              )}
            </div>
          </>
        )}
        {error && <div className="form-error">{error}</div>}
      </div>
    </div>
  );
}
