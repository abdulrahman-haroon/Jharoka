import { GROUPS, PAGES } from "../features/pages";
import { MAX_SHORTCUTS } from "../features/shortcuts";
import { useShortcuts } from "../features/useShortcuts";

export function HomeShortcutsCard() {
  const { list, toggle, move, reset } = useShortcuts();
  const full = list.length >= MAX_SHORTCUTS;
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Home shortcuts</h2>
        <button type="button" className="ghost" onClick={reset}>Reset</button>
      </div>
      <p className="muted">Pick the pages you want as one-click buttons on the left of Home, up to {MAX_SHORTCUTS}. Use the arrows to change their order.</p>
      {list.length > 0 && (
        <div className="hs-group">
          <h3>On Home now</h3>
          <ul className="hs-list hs-ordered">
            {list.map((id, i) => {
              const page = PAGES.find((p) => p.id === id);
              return page ? (
                <li key={id} className="hs-item">
                  {page.icon}<span className="hs-name">{page.label}</span>
                  <span className="hs-order">
                    <button type="button" disabled={i === 0} aria-label={`Move ${page.label} up`} onClick={() => move(id, -1)}>↑</button>
                    <button type="button" disabled={i === list.length - 1} aria-label={`Move ${page.label} down`} onClick={() => move(id, 1)}>↓</button>
                  </span>
                </li>
              ) : null;
            })}
          </ul>
        </div>
      )}
      {GROUPS.map((group) => (
        <div key={group} className="hs-group">
          <h3>{group}</h3>
          <ul className="hs-list">
            {PAGES.filter((p) => p.group === group && p.id !== "home").map((p) => (
              <li key={p.id} className="hs-item">
                <label title={p.subtitle}>
                  <input type="checkbox" checked={list.includes(p.id)} disabled={!list.includes(p.id) && full} onChange={() => toggle(p.id)} />
                  {p.icon}<span className="hs-name">{p.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {full && <p className="muted">That is the most Home can show. Untick one to add another.</p>}
    </section>
  );
}
