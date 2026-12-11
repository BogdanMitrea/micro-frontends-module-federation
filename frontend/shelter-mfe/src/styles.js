// Self-injected, `sh-` namespaced styles for the shelter micro frontend.
const CSS = `
.sh h1 { margin: 0; font-size: 26px; letter-spacing: -0.3px; }
.sh h2 { margin: 0 0 4px; font-size: 20px; }
.sh h3 { margin: 0 0 12px; font-size: 15px; }
.sh-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin-bottom: 22px; }
.sh-head p { margin: 4px 0 0; color: var(--pm-muted, #7a7187); }
.sh-tabs { display: flex; gap: 4px; background: var(--pm-surface-2, #eef1f4); padding: 4px; border-radius: 8px; }
.sh-tab { border: 0; background: transparent; font: inherit; font-weight: 600; padding: 8px 16px; border-radius: 6px; cursor: pointer; color: var(--pm-muted, #7a7187); }
.sh-tab--active { background: var(--pm-surface, #fff); color: var(--pm-text, #2f2a3b); box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
.sh-empty { padding: 48px 0; text-align: center; color: var(--pm-muted, #616e7c); }
.sh-muted { color: var(--pm-muted, #7a7187); font-size: 13px; }
.sh-toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
.sh-toolbar select, .sh-app__actions input { font: inherit; padding: 9px 12px; border-radius: 8px; border: 1px solid var(--pm-border, #eadfd1); background: var(--pm-surface, #fff); }
.sh-count { color: var(--pm-muted, #7a7187); font-size: 14px; font-weight: 600; }
.sh-pill { display: inline-block; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 4px; text-transform: capitalize; background: #fdf3e1; color: #a26b12; }
.sh-pill--approved, .sh-pill--available { background: #e6f3ec; color: #3f7a5c; }
.sh-pill--rejected { background: #fbe9e9; color: #a94444; }
.sh-pill--cancelled, .sh-pill--adopted { background: #efedf2; color: #6c6575; }

.sh-apps { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 16px; }
.sh-app { background: var(--pm-surface, #fff); border-radius: var(--pm-radius, 16px); padding: 18px; box-shadow: var(--pm-shadow); display: flex; flex-direction: column; gap: 8px; }
.sh-app__head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.sh-app__msg { margin: 4px 0; font-style: italic; line-height: 1.5; }
.sh-app__actions { display: flex; gap: 8px; margin-top: 6px; }
.sh-app__actions input { flex: 1; min-width: 0; }
.sh-approve { background: #4d8b6c; }
.sh-approve:hover { background: #3f7a5c; }
.sh-note { font-size: 13px; background: var(--pm-surface-2, #f5ede2); padding: 8px 12px; border-radius: 10px; }

.sh-cats { display: grid; grid-template-columns: 360px 1fr; gap: 24px; align-items: start; }
.sh-form { background: var(--pm-surface, #fff); border-radius: var(--pm-radius, 16px); padding: 20px; box-shadow: var(--pm-shadow); display: flex; flex-direction: column; gap: 12px; position: sticky; top: 84px; }
.sh-row { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
.sh-row input, .sh-row select { width: 100%; }
.sh-photo { aspect-ratio: 16 / 10; border: 2px dashed var(--pm-border, #eadfd1); border-radius: 14px; display: grid; place-items: center; text-align: center;
  cursor: pointer; overflow: hidden; color: var(--pm-muted, #7a7187); font-weight: 700; background: var(--pm-surface-2, #f5ede2); }
.sh-photo:hover { border-color: var(--pm-primary, #e07a5f); }
.sh-photo img { width: 100%; height: 100%; object-fit: cover; }
.sh-catlist { display: flex; flex-direction: column; gap: 10px; }
.sh-cat { display: flex; align-items: center; gap: 14px; background: var(--pm-surface, #fff); padding: 10px; border-radius: 14px; box-shadow: var(--pm-shadow); }
.sh-cat__pic { width: 64px; height: 64px; border-radius: 12px; overflow: hidden; flex-shrink: 0; }
.sh-cat__pic img { width: 100%; height: 100%; object-fit: cover; }
.sh-cat__info { flex: 1; display: flex; flex-direction: column; gap: 3px; align-items: flex-start; }
.sh-cat__actions { display: flex; gap: 2px; }
.sh-cat__actions .btn { padding: 8px 12px; }

.sh-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 14px; margin-bottom: 18px; }
.sh-tile { background: var(--pm-surface, #fff); border-radius: var(--pm-radius, 16px); padding: 18px; box-shadow: var(--pm-shadow); display: flex; flex-direction: column; gap: 4px; }
.sh-tile b { font-size: 26px; color: var(--pm-plum, #3d405b); }
.sh-tile span { font-size: 13px; color: var(--pm-muted, #616e7c); }
.sh-panels { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
.sh-panel { background: var(--pm-surface, #fff); border-radius: var(--pm-radius, 16px); padding: 18px; box-shadow: var(--pm-shadow); }
.sh-bar { display: grid; grid-template-columns: 110px 1fr 28px; gap: 10px; align-items: center; font-size: 13px; margin-bottom: 8px; }
.sh-bar span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sh-bar__track { height: 10px; background: var(--pm-surface-2, #f5ede2); border-radius: 5px; overflow: hidden; }
.sh-bar__fill { height: 100%; background: var(--pm-primary, #e07a5f); border-radius: 5px; }
.sh-bar b { text-align: right; }
.sh-rank { margin: 0 0 16px; padding-left: 20px; font-size: 14px; }
.sh-rank li { margin-bottom: 6px; }
.sh-rank li span { display: inline-block; min-width: 90px; }
.sh-rank b { color: var(--pm-muted, #7a7187); font-weight: 600; font-size: 12px; margin-left: 8px; }
.sh-days { display: flex; gap: 8px; height: 150px; align-items: stretch; }
.sh-day { flex: 1; display: flex; flex-direction: column; gap: 6px; align-items: center; font-size: 11px; color: var(--pm-muted, #7a7187); }
.sh-day__bars { flex: 1; width: 100%; display: flex; gap: 3px; align-items: flex-end; justify-content: center; }
.sh-day__bars > div { width: 40%; min-height: 2px; border-radius: 4px 4px 0 0; }
.sh-day__views { background: var(--pm-sand, #f2cc8f); }
.sh-day__apps { background: var(--pm-primary, #e07a5f); }
.sh-legend { display: flex; gap: 8px; align-items: center; font-size: 12px; color: var(--pm-muted, #7a7187); margin-top: 10px; }
.sh-legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
.sh-foot { margin-top: 16px; }

@media (max-width: 860px) {
  .sh-cats { grid-template-columns: 1fr; }
  .sh-form { position: static; }
  .sh-apps { grid-template-columns: 1fr; }
}
`;

if (!document.getElementById('shelter-mfe-styles')) {
  const el = document.createElement('style');
  el.id = 'shelter-mfe-styles';
  el.textContent = CSS;
  document.head.appendChild(el);
}
