// Self-injected, `ad-` namespaced styles for the adoption micro frontend.
const CSS = `
.ad h1 { margin: 0; font-size: 26px; letter-spacing: -0.3px; }
.ad-lead { color: var(--pm-muted, #7a7187); margin: 4px 0 22px; }
.ad-empty { display: flex; flex-direction: column; gap: 14px; align-items: center; padding: 60px 0; color: var(--pm-muted, #616e7c); }
.ad-empty .btn { text-decoration: none; }
.ad-list { display: flex; flex-direction: column; gap: 16px; }
.ad-card { display: flex; gap: 18px; align-items: flex-start; background: var(--pm-surface, #fff); border-radius: var(--pm-radius, 16px);
  padding: 18px; box-shadow: var(--pm-shadow); border-left: 4px solid var(--pm-sand, #d9a441); transition: box-shadow 0.3s; }
.ad-card--approved { border-left-color: var(--pm-sage, #81b29a); }
.ad-card--rejected { border-left-color: #d98b8b; }
.ad-card--cancelled { border-left-color: #c9c3cf; opacity: 0.75; }
.ad-card--flash { animation: ad-flash 2.4s ease-out; }
@keyframes ad-flash { 0%, 30% { box-shadow: 0 0 0 4px var(--pm-sand, #f2cc8f), var(--pm-shadow); } }
.ad-thumb { width: 96px; height: 96px; border-radius: 14px; object-fit: cover; flex-shrink: 0; background: var(--pm-surface-2, #f5ede2); }
.ad-thumb--empty { display: grid; place-items: center; font-size: 32px; font-weight: 600; color: var(--pm-muted, #616e7c); }
.ad-card__main { flex: 1; min-width: 0; }
.ad-card__head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.ad-card__head h2 { margin: 0; font-size: 22px; }
.ad-pill { font-size: 12px; font-weight: 600; padding: 3px 8px; border-radius: 4px; background: #fdf3e1; color: #a26b12; }
.ad-pill--approved { background: #e6f3ec; color: #3f7a5c; }
.ad-pill--rejected { background: #fbe9e9; color: #a94444; }
.ad-pill--cancelled { background: #efedf2; color: #6c6575; }
.ad-steps { display: flex; gap: 6px; margin: 12px 0; flex-wrap: wrap; }
.ad-step { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: #b5adbd; padding-right: 18px; position: relative; }
.ad-step__dot { width: 10px; height: 10px; border-radius: 50%; background: #e2dce7; }
.ad-step--done { color: var(--pm-plum, #3d405b); }
.ad-step--done .ad-step__dot { background: var(--pm-primary, #e07a5f); }
.ad-msg { margin: 0 0 6px; font-style: italic; color: var(--pm-text, #2f2a3b); }
.ad-meta { font-size: 13px; color: var(--pm-muted, #7a7187); }
.ad-review { margin-top: 10px; font-size: 14px; background: var(--pm-surface-2, #f5ede2); padding: 8px 12px; border-radius: 10px; }
.ad-withdraw { flex-shrink: 0; }
@media (max-width: 640px) {
  .ad-card { flex-wrap: wrap; }
  .ad-thumb { width: 64px; height: 64px; }
}
`;

if (!document.getElementById('adoption-mfe-styles')) {
  const el = document.createElement('style');
  el.id = 'adoption-mfe-styles';
  el.textContent = CSS;
  document.head.appendChild(el);
}
