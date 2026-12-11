import { useCallback, useEffect, useState } from 'react';
import './styles.js';

const STEPS = ['Submitted', 'Under review', 'Decision'];
const STATUS = {
  pending: { label: 'Under review', step: 1 },
  approved: { label: 'Approved', step: 2 },
  rejected: { label: 'Not approved', step: 2 },
  cancelled: { label: 'Withdrawn', step: 2 },
};
const HOME = { apartment: 'Apartment', house: 'House', 'house-with-garden': 'House with garden', farm: 'Farm' };

const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

function Thumb({ catId, name }) {
  const [failed, setFailed] = useState(false);
  return failed
    ? <div className="ad-thumb ad-thumb--empty">{name[0]}</div>
    : <img className="ad-thumb" src={`/api/cats/${catId}/thumbnail`} alt={name} onError={() => setFailed(true)} />;
}

export default function AdoptionApp({ api, user }) {
  const [apps, setApps] = useState(null);
  const [error, setError] = useState(null);
  const [flash, setFlash] = useState(null); // id of the application that just changed (server push)

  const load = useCallback(async () => {
    try {
      setApps(await api('/api/adoptions/mine'));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onNotification = (e) => {
      if (!e.detail.type.startsWith('adoption.')) return;
      setFlash(e.detail.data?.applicationId);
      load();
      setTimeout(() => setFlash(null), 2500);
    };
    window.addEventListener('cat:notification', onNotification);
    return () => window.removeEventListener('cat:notification', onNotification);
  }, [load]);

  const withdraw = async (app) => {
    if (!confirm(`Withdraw your application for ${app.catName}?`)) return;
    try {
      await api(`/api/adoptions/${app.id}`, { method: 'DELETE' });
      emit('cat:toast', { title: 'Application withdrawn', body: app.catName, kind: 'info' });
      load();
    } catch (err) {
      emit('cat:toast', { title: 'Could not withdraw', body: err.message, kind: 'error' });
    }
  };

  if (!user) return <div className="ad-empty">Log in to see your applications.</div>;

  return (
    <div className="ad">
      <h1>My applications</h1>
      <p className="ad-lead">Status changes are updated automatically.</p>

      {error && <div className="form-error">{error}</div>}
      {apps === null && !error && <div className="ad-empty">Loading…</div>}
      {apps?.length === 0 && (
        <div className="ad-empty">
          You have not submitted any applications yet.
          <a className="btn" href="#/browse">Browse cats</a>
        </div>
      )}

      <div className="ad-list">
        {apps?.map((app) => {
          const s = STATUS[app.status];
          return (
            <article key={app.id} className={`ad-card ad-card--${app.status} ${flash === app.id ? 'ad-card--flash' : ''}`}>
              <Thumb catId={app.catId} name={app.catName} />
              <div className="ad-card__main">
                <div className="ad-card__head">
                  <h2>{app.catName}</h2>
                  <span className={`ad-pill ad-pill--${app.status}`}>{s.label}</span>
                </div>
                <div className="ad-steps">
                  {STEPS.map((label, i) => (
                    <div key={label} className={`ad-step ${i <= s.step ? 'ad-step--done' : ''}`}>
                      <span className="ad-step__dot" />{i === 2 && app.status !== 'pending' ? s.label : label}
                    </div>
                  ))}
                </div>
                <p className="ad-msg">"{app.message}"</p>
                <div className="ad-meta">
                  {HOME[app.homeType]} · {app.hasOtherPets ? 'has other pets' : 'no other pets'} · applied {new Date(app.createdAt).toLocaleDateString()}
                </div>
                {app.reviewNote && <div className="ad-review">Shelter note: {app.reviewNote}</div>}
              </div>
              {app.status === 'pending' && (
                <button className="btn btn--ghost ad-withdraw" onClick={() => withdraw(app)}>Withdraw</button>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
