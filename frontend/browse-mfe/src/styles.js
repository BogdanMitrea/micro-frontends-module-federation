// Styles are injected by the micro frontend itself and namespaced with `br-`, so this remote
// ships its own look and never collides with the shell or the other remotes.
const CSS = `
.br h1 { margin: 0 0 6px; font-size: 26px; letter-spacing: -0.3px; }
.br-hero { display: flex; justify-content: space-between; align-items: center; gap: 24px; padding: 24px 28px; border-radius: var(--pm-radius, 10px);
  background: var(--pm-surface, #fff); border: 1px solid var(--pm-border, #dce2e8); margin-bottom: 20px; }
.br-hero p { margin: 0; color: var(--pm-muted, #616e7c); }
.br-hero__count { text-align: right; color: var(--pm-plum, #264653); }
.br-hero__count b { display: block; font-size: 34px; line-height: 1; }
.br-hero__count span { font-size: 13px; color: var(--pm-muted, #616e7c); }

.br-filters { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.br-filters input, .br-filters select { font: inherit; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--pm-border, #eadfd1);
  background: var(--pm-surface, #fff); color: var(--pm-text, #2f2a3b); outline: none; }
.br-filters input:focus, .br-filters select:focus { border-color: var(--pm-primary, #e07a5f); }
.br-search { flex: 1; min-width: 220px; }
.br-meta { font-size: 12px; color: var(--pm-muted, #7a7187); margin: 6px 4px 16px; }
.br-error { padding: 14px; border-radius: 12px; background: #fdecea; color: #b03a3a; margin-bottom: 16px; }
.br-empty { padding: 48px 0; text-align: center; color: var(--pm-muted, #616e7c); }

.br-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 20px; }
.br-card { text-align: left; font: inherit; color: inherit; border: 0; padding: 0; cursor: pointer; background: var(--pm-surface, #fff);
  border-radius: var(--pm-radius, 16px); overflow: hidden; box-shadow: var(--pm-shadow); transition: transform 0.15s, box-shadow 0.15s; }
.br-card:hover { box-shadow: 0 6px 18px rgba(31, 41, 51, 0.12); }
.br-card__pic { position: relative; aspect-ratio: 1; background: var(--pm-surface-2, #f5ede2); }
.br-card__pic img, .br-detail__pic img { width: 100%; height: 100%; object-fit: cover; display: block; }
.br-card__body { padding: 14px 16px 16px; }
.br-card__title { display: flex; justify-content: space-between; align-items: center; font-size: 18px; }
.br-card__sub { color: var(--pm-muted, #7a7187); font-size: 14px; margin-top: 2px; }
.br-sex { font-weight: 800; }
.br-sex--female { color: #d9739b; }
.br-sex--male { color: #5b8fd6; }
.br-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.br-tags span { font-size: 12px; font-weight: 500; padding: 2px 8px; border-radius: 4px; background: var(--pm-surface-2, #eef1f4); color: var(--pm-muted, #616e7c); }
.br-ribbon { position: absolute; top: 12px; left: 12px; background: var(--pm-plum, #3d405b); color: #fff; font-size: 12px; font-weight: 600;
  padding: 3px 8px; border-radius: 4px; }

.br-modal { position: fixed; inset: 0; z-index: 40; background: rgba(47, 42, 59, 0.5); display: grid; place-items: center; padding: 16px; }
.br-detail { position: relative; width: 100%; max-width: 860px; max-height: calc(100vh - 32px); overflow: auto; background: var(--pm-surface, #fff);
  border-radius: 14px; display: grid; grid-template-columns: 1fr 1fr; }
.br-detail__pic { background: var(--pm-surface-2, #f5ede2); min-height: 320px; }
.br-detail__body { padding: 28px; display: flex; flex-direction: column; gap: 6px; }
.br-detail__body h2 { margin: 0; font-size: 26px; }
.br-desc { line-height: 1.55; margin: 12px 0; }
.br-close { position: absolute; top: 12px; right: 12px; z-index: 1; width: 36px; height: 36px; border-radius: 50%; border: 0; background: rgba(255,255,255,0.9);
  font-size: 22px; cursor: pointer; }
.br-note { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; padding: 14px; border-radius: 8px; background: var(--pm-surface-2, #eef1f4); }
.br-apply { display: flex; flex-direction: column; gap: 12px; border-top: 1px solid var(--pm-border, #eadfd1); padding-top: 14px; }
.br-apply h3 { margin: 0; }
.br-apply__row { display: grid; grid-template-columns: 1fr auto; gap: 12px; align-items: end; }
.br-check { display: flex; gap: 8px; align-items: center; font-weight: 600; font-size: 14px; padding-bottom: 10px; }

@media (max-width: 720px) {
  .br-hero { flex-direction: column; align-items: flex-start; padding: 20px; }
  .br-hero__count { text-align: left; }
  .br-detail { grid-template-columns: 1fr; }
  .br-detail__pic { min-height: 240px; aspect-ratio: 4 / 3; }
}
`;

if (!document.getElementById('browse-mfe-styles')) {
  const el = document.createElement('style');
  el.id = 'browse-mfe-styles';
  el.textContent = CSS;
  document.head.appendChild(el);
}
