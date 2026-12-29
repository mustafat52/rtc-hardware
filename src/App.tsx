import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  EXPENSE_CATEGORIES,
  UNITS,
  addExpense,
  addParty,
  addProduct,
  addPurchase,
  addSale,
  adjustStock,
  archiveProduct,
  billDue,
  billShareText,
  dayClosing,
  dayClosingText,
  discountAmount,
  dueReminderText,
  fastMovingProducts,
  homeSummary,
  lastSupplierForProduct,
  normalizeState,
  recentActivity,
  recentCustomers,
  reorderListText,
  setupChecklist,
  suggestedReorderQty,
  whatsappLink,
  clone,
  daysAgoStr,
  deleteExpense,
  emptyState,
  fmtDate,
  fmtMoney,
  hashPassword,
  lastPurchaseRate,
  loadSession,
  loadState,
  partySummaries,
  profitLoss,
  recordPayment,
  round2,
  saveSession,
  saveState,
  seedState,
  todayStr,
  uid,
  updateExpense,
  updateProduct,
  voidPurchase,
  voidSale,
  type Party,
  type Product,
  type ReceiptSize,
  type Purchase,
  type Sale,
  type State,
  type User,
} from './store';

type View = { name: string; param?: string; data?: any };

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

interface Ctx {
  state: State;
  user: User;
  isOwner: boolean;
  go: (name: string, param?: string, data?: any) => void;
  setState: (s: State) => void;
  toast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  printDoc: (node: ReactNode) => void;
}

const num = (s: string) => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
};

function download(filename: string, content: string, type = 'text/csv') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
const toCsv = (rows: (string | number)[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({
  label, hint, helper, error, children, span2,
}: {
  label: string; hint?: string; helper?: string; error?: string; children: ReactNode; span2?: boolean;
}) {
  return (
    <div className={`field${span2 ? ' span2' : ''}${error ? ' has-error' : ''}`}>
      <label>{label}{hint ? <span className="hint"> — {hint}</span> : null}</label>
      {children}
      {error ? <span className="field-error">{error}</span> : helper ? <span className="field-helper">{helper}</span> : null}
    </div>
  );
}

export const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const delay = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

type SavePhase = 'idle' | 'saving' | 'saved';

/**
 * Premium save feel: spinner "Saving…" then a success check, ~620ms total
 * (storage itself is instant). The action runs after the spinner shows;
 * navigation/closing happens after the check, in the caller.
 */
function useSave() {
  const [phase, setPhase] = useState<SavePhase>('idle');
  const busyRef = useRef(false);
  const run = async <T,>(fn: () => T): Promise<T> => {
    if (busyRef.current) throw new Error('__busy__');
    busyRef.current = true;
    setPhase('saving');
    await delay(reducedMotion() ? 60 : 380);
    try {
      const result = fn();
      setPhase('saved');
      await delay(reducedMotion() ? 0 : 240);
      setPhase('idle');
      busyRef.current = false;
      return result;
    } catch (e) {
      setPhase('idle');
      busyRef.current = false;
      throw e;
    }
  };
  return { phase, busy: phase !== 'idle', run };
}

function SaveButton({
  phase, label, savingLabel = 'Saving…', savedLabel = 'Saved', className = 'btn', type = 'submit', onClick,
}: {
  phase: SavePhase; label: string; savingLabel?: string; savedLabel?: string;
  className?: string; type?: 'submit' | 'button'; onClick?: () => void;
}) {
  return (
    <button
      className={`${className} save-btn phase-${phase}`} type={type} onClick={onClick}
      disabled={phase !== 'idle'} aria-live="polite"
    >
      {phase === 'saving' && <span className="spinner" aria-hidden="true" />}
      {phase === 'saved' && (
        <svg className="check-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="M4 12.5 L9.5 18 L20 6.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {phase === 'saving' ? savingLabel : phase === 'saved' ? savedLabel : label}
    </button>
  );
}

function MoneyInput({
  value, onChange, placeholder = '0', autoFocus, ariaLabel,
}: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; ariaLabel?: string;
}) {
  return (
    <span className="input-wrap">
      <span className="input-prefix">₹</span>
      <input
        className="input has-prefix" type="number" min="0" step="any" inputMode="decimal"
        value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        autoFocus={autoFocus} aria-label={ariaLabel}
      />
    </span>
  );
}

function Segmented({
  options, value, onChange, ariaLabel,
}: {
  options: string[]; value: string; onChange: (v: string) => void; ariaLabel?: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={ariaLabel || 'Choose'}>
      {options.map((o) => (
        <button
          key={o} type="button" className={value === o ? 'active' : ''}
          aria-pressed={value === o} onClick={() => onChange(o)}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

function DateField({
  label, value, onChange, hint,
}: {
  label: string; value: string; onChange: (v: string) => void; hint?: string;
}) {
  const today = todayStr();
  const yesterday = daysAgoStr(1);
  return (
    <Field label={label} hint={hint}>
      <input className="input" type="date" value={value} onChange={(e) => onChange(e.target.value)} required />
      <span className="date-chips">
        <button type="button" className={`mini-chip${value === today ? ' active' : ''}`} onClick={() => onChange(today)}>Today</button>
        <button type="button" className={`mini-chip${value === yesterday ? ' active' : ''}`} onClick={() => onChange(yesterday)}>Yesterday</button>
      </span>
    </Field>
  );
}

function EmptyState({
  icon, title, sub, actionLabel, onAction,
}: {
  icon: string; title: string; sub?: string; actionLabel?: string; onAction?: () => void;
}) {
  return (
    <div className="empty">
      <div className="empty-ico" aria-hidden="true">{icon}</div>
      <div className="empty-title">{title}</div>
      {sub && <p>{sub}</p>}
      {actionLabel && onAction && <button className="btn" onClick={onAction}>{actionLabel}</button>}
    </div>
  );
}

function CountUp({ value, money = false }: { value: number; money?: boolean }) {
  const [display, setDisplay] = useState(reducedMotion() ? value : 0);
  useEffect(() => {
    if (reducedMotion()) { setDisplay(value); return; }
    const start = performance.now();
    const from = 0;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min((t - start) / 700, 1);
      const eased = 1 - Math.pow(1 - k, 3);
      setDisplay(round2(from + (value - from) * eased));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{money ? fmtMoney(display) : Math.round(display).toLocaleString('en-IN')}</>;
}

/** Simple glanceable home below desktop width; rich dashboard at >=1024px. */
function useSimpleHome(): boolean {
  const [simple, setSimple] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e: MediaQueryListEvent) => setSimple(e.matches);
    mq.addEventListener('change', onChange);
    setSimple(mq.matches);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return simple;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

function DueBadge({ total, due, status }: { total: number; due: number; status?: string }) {
  if (status === 'void') return <span className="badge red">VOID</span>;
  if (due <= 0) return <span className="badge green">Paid</span>;
  if (due < total) return <span className="badge amber">Part paid · {fmtMoney(due)} due</span>;
  return <span className="badge amber">{fmtMoney(due)} due</span>;
}

function StockBadge({ p }: { p: Product }) {
  if (p.stock <= 0) return <span className="badge red">Out of stock</span>;
  if (p.stock <= p.lowStockQty) return <span className="badge amber">Low stock</span>;
  return <span className="badge green">In stock</span>;
}

// ---------------------------------------------------------------- App shell

export default function App() {
  const [state, setStateRaw] = useState<State>(() => loadState());
  const [sessionId, setSessionId] = useState<string | null>(() => loadSession());
  const [view, setView] = useState<View>({ name: 'dashboard' });
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const [printNode, setPrintNode] = useState<ReactNode>(null);
  const [installPrompt, setInstallPrompt] = useState<Event | null>(null);
  const [booting, setBooting] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [searchOpen, setSearchOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    opts: ConfirmOptions; resolve: (v: boolean) => void; busy: boolean;
  } | null>(null);

  const user = state.users.find((u) => u.id === sessionId && u.active) || null;
  const isOwner = user?.role === 'owner';

  useEffect(() => {
    const t = window.setTimeout(() => setBooting(false), reducedMotion() ? 120 : 600);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (user) setSearchOpen(true);
      } else if (e.key === '/' && !typing && user) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [user]);

  const setState = (next: State) => {
    setStateRaw(next);
    saveState(next);
  };

  const toast = (msg: string, kind: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, msg, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3400);
  };

  const confirm = (opts: ConfirmOptions) =>
    new Promise<boolean>((resolve) => setConfirmState({ opts, resolve, busy: false }));

  const answerConfirm = async (value: boolean) => {
    if (!confirmState) return;
    if (value) {
      setConfirmState({ ...confirmState, busy: true });
      await delay(reducedMotion() ? 60 : 380);
    }
    confirmState.resolve(value);
    setConfirmState(null);
  };

  const go = (name: string, param?: string, data?: any) => setView({ name, param, data });

  const printDoc = (node: ReactNode) => {
    setPrintNode(node);
    window.setTimeout(() => window.print(), 80);
  };

  const logout = () => {
    setSessionId(null);
    saveSession(null);
    setView({ name: 'dashboard' });
  };

  const install = async () => {
    const prompt = installPrompt as unknown as { prompt: () => void; userChoice: Promise<unknown> } | null;
    if (!prompt) return;
    prompt.prompt();
    await prompt.userChoice;
    setInstallPrompt(null);
  };

  const splash = booting && (
    <div className="boot-splash" aria-hidden="true">
      <div className="login-mark boot-mark">{(state.settings.shopName || 'H').trim().charAt(0).toUpperCase()}</div>
      <div className="boot-name">{state.settings.shopName}</div>
      <div className="boot-bar"><span /></div>
      <div className="skeleton-card" />
      <div className="skeleton-card" style={{ height: 44 }} />
    </div>
  );

  const overlays = (
    <>
      {splash}
      {!online && <div className="offline-pill">● Offline — data saved on this device</div>}
      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span className="toast-ico">{t.kind === 'error' ? '!' : t.kind === 'info' ? 'i' : '✓'}</span>
            {t.msg}
          </div>
        ))}
      </div>
      {confirmState && (
        <div className="modal-backdrop" onClick={() => answerConfirm(false)}>
          <div className="modal confirm-modal" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label={confirmState.opts.title}>
            <div className={`confirm-ico${confirmState.opts.danger ? ' danger' : ''}`}>{confirmState.opts.danger ? '!' : '?'}</div>
            <h2>{confirmState.opts.title}</h2>
            <p className="confirm-msg">{confirmState.opts.message}</p>
            <div className="btn-row confirm-actions">
              <button className="btn secondary" onClick={() => answerConfirm(false)} disabled={confirmState.busy}>Cancel</button>
              <button
                className={`btn${confirmState.opts.danger ? ' danger-solid' : ''}`}
                onClick={() => answerConfirm(true)} disabled={confirmState.busy}
              >
                {confirmState.busy && <span className="spinner" aria-hidden="true" />}
                {confirmState.busy ? 'Working…' : confirmState.opts.confirmLabel || 'Yes, continue'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (!user) {
    return (
      <>
        <Login
          state={state}
          shopName={state.settings.shopName}
          onLogin={(u) => {
            setSessionId(u.id);
            saveSession(u.id);
            setView({ name: 'dashboard' });
            toast(['Shop', 'Counter'].includes(u.name.split(' ')[0]) ? 'Welcome back' : `Welcome back, ${u.name.split(' ')[0]}`, 'info');
          }}
        />
        {overlays}
      </>
    );
  }

  const ctx: Ctx = { state, user, isOwner, go, setState, toast, confirm, printDoc };

  const navItems: { name: string; label: string; icon: string; ownerOnly?: boolean }[] = [
    { name: 'dashboard', label: 'Dashboard', icon: '⌂' },
    { name: 'products', label: 'Products / Stock', icon: '▦' },
    { name: 'sale-new', label: 'New Sale', icon: '🧾' },
    { name: 'sales', label: 'Sales', icon: '₹' },
    { name: 'purchase-new', label: 'New Purchase', icon: '⇥' },
    { name: 'purchases', label: 'Purchases', icon: '⇤' },
    { name: 'expenses', label: 'Expenses', icon: '✎' },
    { name: 'customers', label: 'Customers', icon: '◉' },
    { name: 'suppliers', label: 'Suppliers', icon: '◎' },
    { name: 'reports', label: 'Profit & Loss', icon: '↗', ownerOnly: true },
    { name: 'users', label: 'Users', icon: '⚿', ownerOnly: true },
    { name: 'settings', label: 'Settings', icon: '⚙', ownerOnly: true },
  ];
  const visibleNav = navItems.filter((n) => !n.ownerOnly || isOwner);
  const activeNav =
    view.name === 'product' ? 'products'
    : view.name === 'sale' ? 'sales'
    : view.name === 'purchase' ? 'purchases'
    : view.name === 'customer' ? 'customers'
    : view.name === 'supplier' ? 'suppliers'
    : view.name;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-row">
            <div className="brand-mark">{(state.settings.shopName || 'H').trim().charAt(0).toUpperCase()}</div>
            <div>
              <div className="brand-name">{state.settings.shopName}</div>
              <div className="brand-sub">Hardware store system</div>
            </div>
          </div>
          <button className="search-trigger" onClick={() => setSearchOpen(true)}>
            <span>⌕ Search anything…</span>
            <kbd>Ctrl K</kbd>
          </button>
        </div>
        <nav className="nav">
          {visibleNav.map((n) => (
            <button key={n.name} className={activeNav === n.name ? 'active' : ''} onClick={() => go(n.name)}>
              <span className="nav-ico">{n.icon}</span>
              {n.label}
            </button>
          ))}
          {installPrompt && (
            <button onClick={install}>
              <span className="nav-ico">⤓</span>
              Install App
            </button>
          )}
        </nav>
        <div className="sidebar-foot">
          <div className="who">{user.name}</div>
          <div className="role">{user.role} · {user.username}</div>
          <button className="logout-btn" onClick={logout}>Logout</button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <div className="brand-name">{state.settings.shopName}</div>
            <div className="who">{user.name} · {user.role}</div>
          </div>
          <div className="topbar-actions">
            <button onClick={() => setSearchOpen(true)} aria-label="Search">Search</button>
            <button onClick={logout}>Logout</button>
          </div>
        </header>
        <main className="content">
          <div key={`${view.name}-${view.param || ''}`} className="page-enter">
            <CurrentView ctx={ctx} view={view} installAvailable={!!installPrompt} onInstall={install} />
          </div>
        </main>
      </div>

      <nav className="bottom-nav">
        <button className={activeNav === 'dashboard' ? 'active' : ''} onClick={() => go('dashboard')}>
          <span className="bn-ico">⌂</span>Home
        </button>
        <button className={activeNav === 'products' ? 'active' : ''} onClick={() => go('products')}>
          <span className="bn-ico">▦</span>Stock
        </button>
        <button className="fab" onClick={() => go('sale-new')}>
          <span className="bn-ico">+</span>Sale
        </button>
        <button className={activeNav === 'purchases' || activeNav === 'purchase-new' ? 'active' : ''} onClick={() => go('purchases')}>
          <span className="bn-ico">⇤</span>Purchases
        </button>
        <button className={view.name === 'more' ? 'active' : ''} onClick={() => go('more')}>
          <span className="bn-ico">☰</span>More
        </button>
      </nav>

      {searchOpen && <GlobalSearch ctx={ctx} onClose={() => setSearchOpen(false)} />}
      {overlays}
      {printNode && createPortal(printNode, document.getElementById('print-root')!)}
    </div>
  );
}

function GlobalSearch({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { state, go } = ctx;
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const match = (...parts: (string | undefined)[]) =>
    !query || parts.some((x) => (x || '').toLowerCase().includes(query));

  const products = state.products.filter((p) => !p.archived && match(p.name, p.code, p.brand)).slice(0, 5);
  const customers = state.customers.filter((c) => match(c.name, c.phone)).slice(0, 4);
  const suppliers = state.suppliers.filter((c) => match(c.name, c.phone)).slice(0, 4);
  const sales = [...state.sales].sort((a, b) => b.date.localeCompare(a.date))
    .filter((x) => match(x.billNo, x.customerName, x.customerPhone)).slice(0, 4);
  const purchases = [...state.purchases].sort((a, b) => b.date.localeCompare(a.date))
    .filter((x) => match(x.billNo, x.supplierName)).slice(0, 4);
  const nothing = query && !products.length && !customers.length && !suppliers.length && !sales.length && !purchases.length;

  const jump = (name: string, param?: string) => { onClose(); go(name, param); };

  return (
    <div className="modal-backdrop search-backdrop" onClick={onClose}>
      <div className="modal search-modal" onClick={(e) => e.stopPropagation()}>
        <div className="search-box">
          <span className="search-ico">⌕</span>
          <input
            autoFocus value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Search product, customer, supplier or bill no…"
            onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
            aria-label="Global search"
          />
          <button className="icon-btn" onClick={onClose} aria-label="Close search">✕</button>
        </div>
        <div className="search-results">
          {!query && <p className="muted small search-hint">Type a product name or code, a customer, or a bill number like INV-0012.</p>}
          {nothing && <EmptyState icon="⌕" title="Nothing found" sub={`No matches for “${q}”. Check the spelling or try a code.`} />}
          {products.length > 0 && (
            <>
              <div className="search-group">Products</div>
              {products.map((p) => (
                <button key={p.id} className="list-row" onClick={() => jump('product', p.id)}>
                  <span><span className="strong">{p.name}</span><br /><span className="muted small">{p.code} · Stock {p.stock} {p.unit}</span></span>
                  <span className="strong">{fmtMoney(p.sellingPrice)}</span>
                </button>
              ))}
            </>
          )}
          {customers.length > 0 && (
            <>
              <div className="search-group">Customers</div>
              {customers.map((c) => (
                <button key={c.id} className="list-row" onClick={() => jump('customer', c.id)}>
                  <span><span className="strong">{c.name}</span><br /><span className="muted small">{c.phone || 'No phone'}</span></span>
                </button>
              ))}
            </>
          )}
          {suppliers.length > 0 && (
            <>
              <div className="search-group">Suppliers</div>
              {suppliers.map((c) => (
                <button key={c.id} className="list-row" onClick={() => jump('supplier', c.id)}>
                  <span><span className="strong">{c.name}</span><br /><span className="muted small">{c.phone || 'No phone'}</span></span>
                </button>
              ))}
            </>
          )}
          {sales.length > 0 && (
            <>
              <div className="search-group">Sale bills</div>
              {sales.map((x) => (
                <button key={x.id} className="list-row" onClick={() => jump('sale', x.id)}>
                  <span><span className="strong">{x.billNo}</span> · {x.customerName}<br /><span className="muted small">{fmtDate(x.date)}</span></span>
                  <span className="strong">{fmtMoney(x.total)}</span>
                </button>
              ))}
            </>
          )}
          {purchases.length > 0 && (
            <>
              <div className="search-group">Purchases</div>
              {purchases.map((x) => (
                <button key={x.id} className="list-row" onClick={() => jump('purchase', x.id)}>
                  <span><span className="strong">{x.supplierName}</span><br /><span className="muted small">{fmtDate(x.date)} · Bill {x.billNo}</span></span>
                  <span className="strong">{fmtMoney(x.total)}</span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function CurrentView({
  ctx,
  view,
  installAvailable,
  onInstall,
}: {
  ctx: Ctx;
  view: View;
  installAvailable: boolean;
  onInstall: () => void;
}) {
  const ownerGate = (node: ReactNode) =>
    ctx.isOwner ? node : (
      <div className="empty">
        <h2>Owner only</h2>
        <p>This section is only for the shop owner login.</p>
        <button className="btn" onClick={() => ctx.go('dashboard')}>Go to Dashboard</button>
      </div>
    );

  switch (view.name) {
    case 'dashboard': return <Dashboard ctx={ctx} installAvailable={installAvailable} onInstall={onInstall} />;
    case 'more': return <More ctx={ctx} installAvailable={installAvailable} onInstall={onInstall} />;
    case 'products': return <Products ctx={ctx} initialLowOnly={!!view.data?.lowOnly} initialAdd={!!view.data?.add} />;
    case 'product': return <ProductDetail ctx={ctx} id={view.param || ''} />;
    case 'purchases': return <Purchases ctx={ctx} />;
    case 'purchase-new': return <PurchaseNew ctx={ctx} prefill={view.data} />;
    case 'purchase': return <PurchaseDetail ctx={ctx} id={view.param || ''} />;
    case 'sales': return <Sales ctx={ctx} />;
    case 'sale-new': return <SaleNew ctx={ctx} prefill={view.data} />;
    case 'sale': return <SaleDetail ctx={ctx} id={view.param || ''} />;
    case 'expenses': return <Expenses ctx={ctx} initialAdd={!!view.data?.add} />;
    case 'customers': return <Parties ctx={ctx} type="customer" />;
    case 'customer': return <PartyDetail ctx={ctx} type="customer" id={view.param || ''} />;
    case 'suppliers': return <Parties ctx={ctx} type="supplier" />;
    case 'supplier': return <PartyDetail ctx={ctx} type="supplier" id={view.param || ''} />;
    case 'reports': return ownerGate(<Reports ctx={ctx} />);
    case 'users': return ownerGate(<Users ctx={ctx} />);
    case 'settings': return ownerGate(<Settings ctx={ctx} />);
    default: return <Dashboard ctx={ctx} installAvailable={installAvailable} onInstall={onInstall} />;
  }
}

// ---------------------------------------------------------------- Login

function Login({ state, shopName, onLogin }: { state: State; shopName: string; onLogin: (u: User) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const save = useSave();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const u = await save.run(() => {
        const found = state.users.find(
          (x) => x.username.toLowerCase() === username.trim().toLowerCase() && x.passwordHash === hashPassword(password),
        );
        if (!found) throw new Error('Wrong username or password. Please try again.');
        if (!found.active) throw new Error('This login is deactivated. Ask the owner to activate it.');
        return found;
      });
      onLogin(u);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') {
        setError(err.message);
        setShakeKey((k) => k + 1);
      }
    }
  };

  const fillDemo = (role: 'owner' | 'employee') => {
    setUsername(role);
    setPassword(role === 'owner' ? 'owner123' : 'employee123');
    setError('');
  };

  return (
    <div className="login-wrap">
      <form key={shakeKey} className={`login-card${error ? ' shake' : ''}`} onSubmit={submit}>
        <div className="login-mark">{(shopName || 'H').trim().charAt(0).toUpperCase()}</div>
        <h1>{shopName}</h1>
        <p className="sub">Stock, purchases, sales and profit — in one simple system.</p>
        {error && <div className="error-box">{error}</div>}
        <Field label="Username">
          <input
            className="input input-lg" value={username} onChange={(e) => setUsername(e.target.value)}
            autoComplete="username" placeholder="Enter username" required autoFocus
          />
        </Field>
        <Field label="Password">
          <span className="input-wrap">
            <input
              className="input input-lg has-suffix" type={showPassword ? 'text' : 'password'}
              value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password" placeholder="Enter password" required
            />
            <button
              type="button" className="input-suffix-btn" onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </span>
        </Field>
        <SaveButton phase={save.phase} label="Login" savingLabel="Checking…" savedLabel="Welcome!" />
        <div className="demo-hint">
          <strong>Demo logins</strong> — tap a card to fill:
          <div className="role-cards">
            <button type="button" className={`role-card${username === 'owner' ? ' active' : ''}`} onClick={() => fillDemo('owner')}>
              <span className="role-ico">⚿</span>
              <span className="strong">Owner</span>
              <span className="muted small">owner / owner123<br />Sees profit &amp; reports</span>
            </button>
            <button type="button" className={`role-card${username === 'employee' ? ' active' : ''}`} onClick={() => fillDemo('employee')}>
              <span className="role-ico">◉</span>
              <span className="strong">Employee</span>
              <span className="muted small">employee / employee123<br />Billing &amp; stock only</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Dashboard / More

function Dashboard({
  ctx, installAvailable, onInstall,
}: {
  ctx: Ctx; installAvailable?: boolean; onInstall?: () => void;
}) {
  const { state, isOwner, go, setState, toast, user } = ctx;
  const simpleHome = useSimpleHome();
  const today = todayStr();
  const [chartSel, setChartSel] = useState<string | null>(null);
  const todaySales = state.sales.filter((x) => x.status === 'active' && x.date === today);
  const todayPurchases = state.purchases.filter((x) => x.status === 'active' && x.date === today);
  const todayExpenses = state.expenses.filter((e) => e.date === today);
  const salesToday = round2(todaySales.reduce((a, x) => a + x.total, 0));
  const purchasesToday = round2(todayPurchases.reduce((a, x) => a + x.total, 0));
  const expensesToday = round2(todayExpenses.reduce((a, e) => a + e.amount, 0));
  const plToday = useMemo(() => profitLoss(state, today, today), [state, today]);
  const closing = useMemo(() => dayClosing(state, today), [state, today]);
  const margin = salesToday > 0 ? Math.round((plToday.grossProfit / salesToday) * 100) : 0;
  const lowStock = state.products.filter((x) => !x.archived && x.stock <= x.lowStockQty);
  const receivable = round2(state.sales.filter((x) => x.status === 'active').reduce((a, x) => a + billDue(state, x), 0));
  const payable = round2(state.purchases.filter((x) => x.status === 'active').reduce((a, x) => a + billDue(state, x), 0));
  const stockValue = round2(state.products.filter((x) => !x.archived).reduce((a, x) => a + x.stock * x.avgCost, 0));

  const hour = new Date().getHours();
  const greetingBase = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = user.name.split(' ')[0];
  const greeting = ['Shop', 'Counter'].includes(firstName) ? greetingBase : `${greetingBase}, ${firstName}`;

  const last7 = Array.from({ length: 7 }, (_, i) => {
    const date = daysAgoStr(6 - i);
    const total = state.sales
      .filter((x) => x.status === 'active' && x.date === date)
      .reduce((a, x) => a + x.total, 0);
    const label = new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' });
    return { date, total: round2(total), label, isToday: i === 6 };
  });
  const maxBar = Math.max(...last7.map((d) => d.total), 1);
  const selDay = last7.find((d) => d.date === chartSel) || last7[6];

  const recentSales = [...state.sales].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  const recentPurchases = [...state.purchases].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

  // First-run setup checklist (owner): shown until dismissed / complete.
  const steps = setupChecklist(state);
  const stepsDone = steps.filter((x) => x.done).length;
  const showSetup = isOwner && !state.settings.setupDismissed && stepsDone < steps.length;
  const dismissSetup = () => {
    const next = clone(state);
    next.settings.setupDismissed = true;
    setState(next);
  };

  // Backup reminder (owner): never backed up or older than 14 days.
  const lastBackup = state.settings.lastBackupAt;
  const backupAgeDays = lastBackup
    ? Math.floor((new Date(today).getTime() - new Date(lastBackup).getTime()) / 86400000)
    : null;
  const nudgeUntil = state.settings.backupNudgeDismissedUntil;
  const showBackupNudge = isOwner && (backupAgeDays === null || backupAgeDays > 14) && (!nudgeUntil || nudgeUntil < today);
  const dismissBackupNudge = () => {
    const next = clone(state);
    const d = new Date();
    d.setDate(d.getDate() + 7);
    next.settings.backupNudgeDismissedUntil = todayStr(d);
    setState(next);
  };

  const shareReorder = async () => {
    const text = reorderListText(state);
    if (await copyText(text)) toast('Reorder list copied — paste it anywhere');
    else toast('Could not copy reorder list', 'error');
  };

  const purchasePrefill = (productId: string) => {
    const product = state.products.find((x) => x.id === productId);
    if (!product) return;
    const last = lastSupplierForProduct(state, productId);
    go('purchase-new', undefined, {
      supplierName: last?.supplierName || '',
      items: [{ label: productLabel(product), qty: String(suggestedReorderQty(product)), rate: last ? String(last.rate) : '' }],
    });
  };

  const copyClosing = async () => {
    if (await copyText(dayClosingText(state, today))) toast('Day closing summary copied');
    else toast('Could not copy summary', 'error');
  };

  // ----- Simple mobile/tablet home: one glance, detail one tap deeper -----
  if (simpleHome) {
    const summary = homeSummary(state, today, isOwner);
    const activity = recentActivity(state, today, isOwner, 4);
    const shortDate = new Date(today + 'T00:00:00').toLocaleDateString('en-IN', {
      weekday: 'short', day: 'numeric', month: 'short',
    });
    const profit = summary.netProfitToday;
    const heroSentence = summary.billsToday === 0
      ? 'No sales yet today — tap Sale to make your first bill.'
      : isOwner && profit !== null
        ? null // rendered below with coloured profit/loss
        : `${summary.billsToday} bill${summary.billsToday === 1 ? '' : 's'} made today.`;

    type Attention = { key: string; icon: string; text: string; onTap: () => void; onDismiss?: () => void };
    const attention: Attention[] = [];
    if (summary.lowStockCount > 0) {
      attention.push({
        key: 'low', icon: '⚠',
        text: `${summary.lowStockCount} item${summary.lowStockCount === 1 ? '' : 's'} running low — order soon`,
        onTap: () => go('products', undefined, { lowOnly: true }),
      });
    }
    if (isOwner && summary.receivable !== null && summary.receivable > 0) {
      attention.push({
        key: 'receivable', icon: '◉',
        text: `Customers owe you ${fmtMoney(summary.receivable)}`,
        onTap: () => go('customers'),
      });
    }
    if (isOwner && summary.payable !== null && summary.payable > 0) {
      attention.push({
        key: 'payable', icon: '◎',
        text: `You owe suppliers ${fmtMoney(summary.payable)}`,
        onTap: () => go('suppliers'),
      });
    }
    // Setup / backup / install only as one slim row, and only when the
    // real attention list is short — home must stay calm.
    if (attention.length < 3 && showSetup) {
      const nextStep = steps.find((x) => !x.done);
      attention.push({
        key: 'setup', icon: '⚙',
        text: `Finish setting up your shop — ${stepsDone} of ${steps.length} done`,
        onTap: () => go(nextStep ? nextStep.view : 'settings'),
        onDismiss: dismissSetup,
      });
    } else if (attention.length < 3 && showBackupNudge) {
      attention.push({
        key: 'backup', icon: '⤓',
        text: 'Take a backup of your shop data',
        onTap: () => go('settings'),
        onDismiss: dismissBackupNudge,
      });
    } else if (attention.length < 3 && installAvailable && onInstall) {
      attention.push({
        key: 'install', icon: '⤓',
        text: 'Install this app on your phone',
        onTap: onInstall,
      });
    }

    const actions = isOwner
      ? [
          { label: 'Sale', icon: '🧾', primary: true, onTap: () => go('sale-new') },
          { label: 'Purchase', icon: '⇥', primary: false, onTap: () => go('purchase-new') },
          { label: 'Expense', icon: '✎', primary: false, onTap: () => go('expenses', undefined, { add: true }) },
          { label: 'Product', icon: '▦', primary: false, onTap: () => go('products', undefined, { add: true }) },
        ]
      : [
          { label: 'Sale', icon: '🧾', primary: true, onTap: () => go('sale-new') },
          { label: 'Purchase', icon: '⇥', primary: false, onTap: () => go('purchase-new') },
          { label: 'Expense', icon: '✎', primary: false, onTap: () => go('expenses', undefined, { add: true }) },
          { label: 'Stock', icon: '▦', primary: false, onTap: () => go('products') },
        ];

    return (
      <div className="simple-home">
        <p className="simple-greeting">{greeting} · {shortDate}</p>

        <section className="simple-hero" aria-label="Today's sales">
          <div className="simple-hero-label">Today's sales</div>
          <div className="simple-hero-amount"><CountUp value={summary.salesToday} money /></div>
          {heroSentence ? (
            <p className="simple-hero-sentence">{heroSentence}</p>
          ) : (
            <p className="simple-hero-sentence">
              {summary.billsToday} bill{summary.billsToday === 1 ? '' : 's'} ·{' '}
              {profit !== null && profit >= 0 ? (
                <span className="pos">Profit {fmtMoney(profit)} after expenses</span>
              ) : (
                <span className="neg">Loss {fmtMoney(Math.abs(profit ?? 0))} today</span>
              )}
            </p>
          )}
        </section>

        <div className="simple-actions">
          {actions.map((a) => (
            <button key={a.label} className={a.primary ? 'primary' : ''} onClick={a.onTap}>
              <span className="sa-ico" aria-hidden="true">{a.icon}</span>
              {a.label}
            </button>
          ))}
        </div>

        <h2 className="simple-section-title">Needs your attention</h2>
        <div className="card simple-list">
          {attention.length === 0 ? (
            <div className="simple-row calm">
              <span className="simple-row-ico ok" aria-hidden="true">✓</span>
              <span>All good — nothing needs attention</span>
            </div>
          ) : (
            attention.map((row) => (
              <div key={row.key} className="simple-row-wrap">
                <button className="simple-row" onClick={row.onTap}>
                  <span className="simple-row-ico" aria-hidden="true">{row.icon}</span>
                  <span className="simple-row-text">{row.text}</span>
                  <span className="simple-row-arrow" aria-hidden="true">›</span>
                </button>
                {row.onDismiss && (
                  <button className="simple-row-dismiss" onClick={row.onDismiss} aria-label="Dismiss">✕</button>
                )}
              </div>
            ))
          )}
        </div>

        <div className="simple-section-head">
          <h2 className="simple-section-title">{activity.isToday ? "Today's activity" : 'Recent activity'}</h2>
          <button className="back-link" onClick={() => go('sales')}>See all</button>
        </div>
        <div className="card simple-list">
          {activity.items.length === 0 ? (
            <div className="simple-row calm">
              <span className="simple-row-text muted">Nothing yet. Your sales will appear here.</span>
            </div>
          ) : (
            activity.items.map((item) => (
              <button key={`${item.kind}-${item.id}`} className="simple-row" onClick={() => go(item.view, item.param)}>
                <span className="simple-row-ico" aria-hidden="true">
                  {item.kind === 'sale' ? '🧾' : item.kind === 'purchase' ? '⇥' : '✎'}
                </span>
                <span className="simple-row-text">
                  {item.title}
                  <span className="simple-row-sub">
                    {activity.isToday ? item.sub : `${fmtDate(item.date)}${item.sub ? ` · ${item.sub}` : ''}`}
                  </span>
                </span>
                <span className="simple-row-amount">{fmtMoney(item.amount)}</span>
              </button>
            ))
          )}
        </div>

        {isOwner && (
          <button className="btn secondary simple-report-btn" onClick={() => go('reports')}>
            See full report
            <span aria-hidden="true">›</span>
          </button>
        )}
      </div>
    );
  }


  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{greeting}</h1>
          <div className="sub">{fmtDate(today)} · {state.settings.shopName}</div>
        </div>
      </div>

      {installAvailable && onInstall && (
        <div className="install-banner">
          <div>
            <strong>Install this app on your phone</strong>
            <div className="small">One tap from the home screen, works offline too.</div>
          </div>
          <button className="btn small" onClick={onInstall}>Install App</button>
        </div>
      )}

      {showSetup && (
        <div className="card setup-card">
          <div className="setup-head">
            <div>
              <h2>Set up your shop</h2>
              <div className="muted small">{stepsDone} of {steps.length} done — a few minutes and you are ready.</div>
            </div>
            <div className="setup-ring" style={{ ['--pct' as any]: `${(stepsDone / steps.length) * 100}%` }}>
              <span>{Math.round((stepsDone / steps.length) * 100)}%</span>
            </div>
          </div>
          <div className="setup-bar"><span style={{ width: `${(stepsDone / steps.length) * 100}%` }} /></div>
          {steps.map((step) => (
            <button key={step.key} className={`setup-step${step.done ? ' done' : ''}`} onClick={() => go(step.view)}>
              <span className="setup-check">{step.done ? '✓' : ''}</span>
              <span>{step.label}</span>
              {!step.done && <span className="setup-go">→</span>}
            </button>
          ))}
          <button className="back-link" onClick={dismissSetup}>Dismiss for now</button>
        </div>
      )}

      {showBackupNudge && (
        <div className="nudge-banner">
          <div>
            <strong>Backup reminder</strong>
            <div className="small">
              {backupAgeDays === null
                ? 'You have not downloaded a backup yet. Data lives on this device — keep a copy safe.'
                : `Last backup was ${backupAgeDays} days ago. Download a fresh copy to be safe.`}
            </div>
          </div>
          <div className="btn-row">
            <button className="btn small" onClick={() => go('settings')}>Backup Now</button>
            <button className="btn secondary small" onClick={dismissBackupNudge}>Later</button>
          </div>
        </div>
      )}

      <div className="quick-actions">
        <button onClick={() => go('sale-new')}><span className="qa-ico">🧾</span>New Sale</button>
        <button onClick={() => go('purchase-new')}><span className="qa-ico">⇥</span>New Purchase</button>
        <button onClick={() => go('expenses')}><span className="qa-ico">✎</span>Add Expense</button>
        <button onClick={() => go('products')}><span className="qa-ico">▦</span>Add Product</button>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Today's Sales</div>
          <div className="value"><CountUp value={salesToday} money /></div>
          <div className="note">{todaySales.length} bill{todaySales.length === 1 ? '' : 's'} today</div>
        </div>
        {isOwner ? (
          <>
            <div className="stat">
              <div className="label">Today's Purchases</div>
              <div className="value"><CountUp value={purchasesToday} money /></div>
              <div className="note">{todayPurchases.length} purchase{todayPurchases.length === 1 ? '' : 's'} today</div>
            </div>
            <div className="stat">
              <div className="label">Today's Expenses</div>
              <div className="value"><CountUp value={expensesToday} money /></div>
              <div className="note">{todayExpenses.length} expense{todayExpenses.length === 1 ? '' : 's'} today</div>
            </div>
            <div className="stat">
              <div className="label">Net Profit Today</div>
              <div className={`value ${plToday.netProfit >= 0 ? 'pos' : 'neg'}`}><CountUp value={plToday.netProfit} money /></div>
              <div className="note">{plToday.netProfit >= 0 ? 'Profit' : 'Loss'} after expenses · {margin}% margin</div>
            </div>
          </>
        ) : (
          <>
            <div className="stat">
              <div className="label">Bills Today</div>
              <div className="value"><CountUp value={todaySales.length} /></div>
              <div className="note">Sales bills made today</div>
            </div>
            <button className="stat stat-tap" onClick={() => go('products')}>
              <div className="label">Low Stock Items</div>
              <div className="value"><CountUp value={lowStock.length} /></div>
              <div className="note">Items to reorder soon →</div>
            </button>
            <div className="stat">
              <div className="label">Total Products</div>
              <div className="value"><CountUp value={state.products.filter((x) => !x.archived).length} /></div>
              <div className="note">Products in stock list</div>
            </div>
          </>
        )}
      </div>

      {isOwner && (
        <div className="stat-grid">
          <div className="stat">
            <div className="label">Stock Value</div>
            <div className="value"><CountUp value={stockValue} money /></div>
            <div className="note">At average purchase price</div>
          </div>
          <button className="stat stat-tap" onClick={() => go('customers')}>
            <div className="label">Customer Dues</div>
            <div className="value"><CountUp value={receivable} money /></div>
            <div className="note">To receive from customers →</div>
          </button>
          <button className="stat stat-tap" onClick={() => go('suppliers')}>
            <div className="label">Supplier Dues</div>
            <div className="value"><CountUp value={payable} money /></div>
            <div className="note">To pay to suppliers →</div>
          </button>
          <button className="stat stat-tap" onClick={() => go('products')}>
            <div className="label">Low Stock Items</div>
            <div className="value"><CountUp value={lowStock.length} /></div>
            <div className="note">Items to reorder soon →</div>
          </button>
        </div>
      )}

      {isOwner && (
        <div className="card day-closing" id="day-closing">
          <div className="card-head-row">
            <h2>Day Closing — Today</h2>
            <button className="btn secondary small" onClick={copyClosing}>Copy Summary</button>
          </div>
          <div className="closing-grid">
            <div><span className="k">Sales ({closing.billsCount} bills)</span><span className="v">{fmtMoney(closing.salesTotal)}</span></div>
            <div><span className="k">Collection</span><span className="v">{fmtMoney(closing.collectionTotal)}</span></div>
            <div><span className="k">Expenses</span><span className="v">-{fmtMoney(closing.expensesTotal)}</span></div>
            <div><span className="k">Purchases paid</span><span className="v">-{fmtMoney(closing.purchasesPaid)}</span></div>
            <div className="closing-net">
              <span className="k">Net cash movement</span>
              <span className={`v ${closing.netCash >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(closing.netCash)}</span>
            </div>
          </div>
          <div className="collection-split">
            {['Cash', 'UPI', 'Card', 'Bank Transfer'].map((mode) => (
              <span key={mode} className="collection-chip">
                {mode} <strong>{fmtMoney(closing.collectionByMode[mode] || 0)}</strong>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="two-col">
        <div>
          <div className="card">
            <div className="card-head-row">
              <h2>Sales — Last 7 Days</h2>
              <span className="muted small">{selDay.isToday ? 'Today' : fmtDate(selDay.date)}: <strong>{fmtMoney(selDay.total)}</strong></span>
            </div>
            <div className="chart">
              {last7.map((d) => (
                <button
                  type="button" className={`bar-col${chartSel === d.date ? ' selected' : ''}`} key={d.date}
                  onClick={() => setChartSel(d.date)}
                  title={`${fmtDate(d.date)}: ${fmtMoney(d.total)}`}
                  aria-label={`${fmtDate(d.date)} sales ${fmtMoney(d.total)}`}
                >
                  <span className="bar-value">{d.total > 0 ? fmtMoney(d.total) : ''}</span>
                  <span
                    className={`bar${d.isToday ? ' today' : ''}`}
                    style={{ height: `${Math.max((d.total / maxBar) * 100, 2)}%` }}
                  />
                  <span className="bar-label">{d.isToday ? 'Today' : d.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="card">
            <h2>Recent Sales</h2>
            {recentSales.length === 0 && <p className="muted">No sales yet. Tap New Sale to make your first bill.</p>}
            {recentSales.map((x) => (
              <button key={x.id} className="list-row" onClick={() => go('sale', x.id)}>
                <span>
                  <span className="strong">{x.billNo}</span> · {x.customerName}
                  <br />
                  <span className="muted small">{fmtDate(x.date)}{x.status === 'void' ? ' · VOID' : ''}</span>
                </span>
                <span className="strong">{fmtMoney(x.total)}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="card">
            <div className="card-head-row">
              <h2>Low Stock — Reorder Soon</h2>
              {lowStock.length > 0 && (
                <button className="btn secondary small" onClick={shareReorder}>Copy Reorder List</button>
              )}
            </div>
            {lowStock.length === 0 && <p className="muted">All products are well stocked. ✓</p>}
            {lowStock.map((prod) => (
              <div key={prod.id} className="list-row low-row">
                <button className="low-main" onClick={() => go('product', prod.id)}>
                  <span className="strong">{prod.name}</span>
                  <br />
                  <span className="muted small">
                    Stock {prod.stock} {prod.unit} · alert below {prod.lowStockQty} · order {suggestedReorderQty(prod)} {prod.unit}
                  </span>
                </button>
                <span className="low-actions">
                  <StockBadge p={prod} />
                  <button className="btn small" onClick={() => purchasePrefill(prod.id)}>Purchase</button>
                </span>
              </div>
            ))}
          </div>

          <div className="card">
            <h2>Recent Purchases</h2>
            {recentPurchases.length === 0 && <p className="muted">No purchases yet.</p>}
            {recentPurchases.map((x) => (
              <button key={x.id} className="list-row" onClick={() => go('purchase', x.id)}>
                <span>
                  <span className="strong">{x.supplierName}</span>
                  <br />
                  <span className="muted small">{fmtDate(x.date)} · Bill {x.billNo}{x.status === 'void' ? ' · VOID' : ''}</span>
                </span>
                <span className="strong">{fmtMoney(x.total)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function More({ ctx, installAvailable, onInstall }: { ctx: Ctx; installAvailable: boolean; onInstall: () => void }) {
  const { go, isOwner } = ctx;
  const items: { name: string; label: string; icon: string; sub: string; ownerOnly?: boolean }[] = [
    { name: 'sales', label: 'Sales', icon: '₹', sub: 'All sale bills' },
    { name: 'purchase-new', label: 'New Purchase', icon: '⇥', sub: 'Add stock purchase' },
    { name: 'expenses', label: 'Expenses', icon: '✎', sub: 'Rent, salary, transport…' },
    { name: 'customers', label: 'Customers', icon: '◉', sub: 'Customer dues' },
    { name: 'suppliers', label: 'Suppliers', icon: '◎', sub: 'Supplier dues' },
    { name: 'reports', label: 'Profit & Loss', icon: '↗', sub: 'Reports and exports', ownerOnly: true },
    { name: 'users', label: 'Users', icon: '⚿', sub: 'Employee logins', ownerOnly: true },
    { name: 'settings', label: 'Settings', icon: '⚙', sub: 'Shop details and backup', ownerOnly: true },
  ];
  return (
    <div>
      <div className="page-head"><h1>More</h1></div>
      <div className="more-grid">
        {items.filter((i) => !i.ownerOnly || isOwner).map((i) => (
          <button key={i.name} onClick={() => go(i.name)}>
            <span className="m-ico">{i.icon}</span>
            {i.label}
            <span className="m-sub">{i.sub}</span>
          </button>
        ))}
        {installAvailable && (
          <button onClick={onInstall}>
            <span className="m-ico">⤓</span>
            Install App
            <span className="m-sub">Add to home screen</span>
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Products

function ProductFormModal({
  ctx,
  product,
  onClose,
}: {
  ctx: Ctx;
  product?: Product;
  onClose: () => void;
}) {
  const { state, isOwner, setState, toast } = ctx;
  const [name, setName] = useState(product?.name || '');
  const [code, setCode] = useState(product?.code || '');
  const [category, setCategory] = useState(product?.category || '');
  const [brand, setBrand] = useState(product?.brand || '');
  const [unit, setUnit] = useState(product?.unit || 'pcs');
  const [sellingPrice, setSellingPrice] = useState(product ? String(product.sellingPrice) : '');
  const [openingStock, setOpeningStock] = useState(product ? String(product.openingStock) : '0');
  const [openingCost, setOpeningCost] = useState(product ? String(product.openingCost) : '');
  const [lowStockQty, setLowStockQty] = useState(
    product ? String(product.lowStockQty) : String(state.settings.defaultLowStock),
  );
  const [error, setError] = useState('');
  const save = useSave();
  const categories = [...new Set(state.products.map((p) => p.category).filter(Boolean))];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Product name is required');
    if (!(num(sellingPrice) > 0)) return setError('Enter a selling price more than ₹0');
    setError('');
    try {
      await save.run(() => {
        if (product) {
          setState(
            updateProduct(state, product.id, {
              name: name.trim(),
              code: code.trim(),
              category: category.trim() || 'General',
              brand: brand.trim(),
              unit,
              sellingPrice: num(sellingPrice),
              lowStockQty: num(lowStockQty),
            }),
          );
        } else {
          setState(
            addProduct(state, {
              name: name.trim(),
              code: code.trim(),
              category: category.trim() || 'General',
              brand: brand.trim(),
              unit,
              sellingPrice: num(sellingPrice),
              openingStock: num(openingStock),
              openingCost: isOwner ? num(openingCost) : 0,
              lowStockQty: num(lowStockQty),
            }),
          );
        }
      });
      toast(product ? 'Product updated' : `Product added · ${name.trim()}`);
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <Modal title={product ? 'Edit Product' : 'Add Product'} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <div className="form-grid">
          <Field label="Product name" span2>
            <input className="input input-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cement 50kg Bag" required autoFocus />
          </Field>
          <Field label="Code / SKU">
            <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. CEM-50" />
          </Field>
          <Field label="Category">
            <input className="input" value={category} onChange={(e) => setCategory(e.target.value)} list="cat-list" placeholder="e.g. Plumbing" />
            <datalist id="cat-list">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Brand">
            <input className="input" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="e.g. Supreme" />
          </Field>
          <Field label="Unit">
            <select className="input" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </Field>
          <Field label="Selling price" helper="Price per unit for customers">
            <MoneyInput value={sellingPrice} onChange={setSellingPrice} ariaLabel="Selling price" />
          </Field>
          <Field label="Low stock alert qty" helper="Warn me below this qty">
            <span className="input-wrap">
              <input className="input has-suffix" type="number" min="0" step="any" inputMode="decimal" value={lowStockQty} onChange={(e) => setLowStockQty(e.target.value)} />
              <span className="input-suffix">{unit}</span>
            </span>
          </Field>
          {!product && (
            <>
              <Field label="Opening stock qty" hint="stock already in shop">
                <span className="input-wrap">
                  <input className="input has-suffix" type="number" min="0" step="any" inputMode="decimal" value={openingStock} onChange={(e) => setOpeningStock(e.target.value)} />
                  <span className="input-suffix">{unit}</span>
                </span>
              </Field>
              {isOwner && (
                <Field label="Opening cost per unit" hint="what you paid">
                  <MoneyInput value={openingCost} onChange={setOpeningCost} ariaLabel="Opening cost per unit" />
                </Field>
              )}
            </>
          )}
        </div>
        {product && <p className="muted small">Stock qty changes through purchases, sales and stock adjustment — not from here.</p>}
        <div className="btn-row">
          <SaveButton phase={save.phase} label={product ? 'Save Changes' : 'Add Product'} />
          <button className="btn secondary" type="button" onClick={onClose} disabled={save.busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function Products({ ctx, initialLowOnly = false, initialAdd = false }: { ctx: Ctx; initialLowOnly?: boolean; initialAdd?: boolean }) {
  const { state, isOwner, go, toast } = ctx;
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [lowOnly, setLowOnly] = useState(initialLowOnly);
  const [showForm, setShowForm] = useState(initialAdd);

  const categories = ['All', ...new Set(state.products.filter((p) => !p.archived).map((p) => p.category))];
  const products = state.products
    .filter((p) => !p.archived)
    .filter((p) => category === 'All' || p.category === category)
    .filter((p) => !lowOnly || p.stock <= p.lowStockQty)
    .filter((p) => {
      const q = search.trim().toLowerCase();
      return !q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || p.brand.toLowerCase().includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Products / Stock</h1>
          <div className="sub">{products.length} product{products.length === 1 ? '' : 's'} shown</div>
        </div>
        <button className="btn" onClick={() => setShowForm(true)}>+ Add Product</button>
      </div>

      <div className="toolbar">
        <input
          className="input grow" placeholder="Search product, code or brand…"
          value={search} onChange={(e) => setSearch(e.target.value)}
        />
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          {categories.map((c) => <option key={c} value={c}>{c === 'All' ? 'All categories' : c}</option>)}
        </select>
        <button className={`chip${lowOnly ? ' active' : ''}`} onClick={() => setLowOnly(!lowOnly)}>
          Low stock only
        </button>
      </div>

      {lowOnly && products.length > 0 && (
        <div className="info-box reorder-bar">
          <span>{products.length} item{products.length === 1 ? '' : 's'} to reorder.</span>
          <button
            className="btn secondary small"
            onClick={async () => {
              if (await copyText(reorderListText(state))) toast('Reorder list copied — paste it anywhere');
              else toast('Could not copy reorder list', 'error');
            }}
          >
            Copy Reorder List
          </button>
        </div>
      )}
      {products.length === 0 && (
        <EmptyState
          icon="▦" title="No products found"
          sub={search || lowOnly ? 'Try a different search or clear the filters.' : 'Add your first product to start billing and stock entry.'}
          actionLabel="+ Add Product" onAction={() => setShowForm(true)}
        />
      )}
      <div className="product-grid">
        {products.map((p) => {
          const lastRate = lastPurchaseRate(state, p.id);
          return (
            <button key={p.id} className="product-card" onClick={() => go('product', p.id)}>
              <div className="p-name">{p.name}</div>
              <div className="p-meta">{[p.code, p.brand, p.category].filter(Boolean).join(' · ')}</div>
              <div className="p-rows">
                <span className="k">Stock</span>
                <span className="v">{p.stock} {p.unit}</span>
                <span className="k">Selling price</span>
                <span className="v">{fmtMoney(p.sellingPrice)}</span>
                {isOwner && (
                  <>
                    <span className="k">Avg purchase price</span>
                    <span className="v">{p.avgCost > 0 ? fmtMoney(p.avgCost) : '-'}</span>
                    <span className="k">Last purchase price</span>
                    <span className="v">{lastRate !== null ? fmtMoney(lastRate) : '-'}</span>
                    <span className="k">Stock value</span>
                    <span className="v">{fmtMoney(round2(p.stock * p.avgCost))}</span>
                  </>
                )}
              </div>
              <div style={{ marginTop: 10 }}><StockBadge p={p} /></div>
            </button>
          );
        })}
      </div>
      {showForm && <ProductFormModal ctx={ctx} onClose={() => setShowForm(false)} />}
    </div>
  );
}

function ProductDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, confirm } = ctx;
  const [showEdit, setShowEdit] = useState(false);
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [error, setError] = useState('');
  const save = useSave();
  const product = state.products.find((p) => p.id === id);

  if (!product) {
    return (
      <div className="empty">
        <p>Product not found.</p>
        <button className="btn" onClick={() => go('products')}>Back to Products</button>
      </div>
    );
  }

  const purchaseHistory = state.purchases
    .filter((p) => p.items.some((i) => i.productId === product.id))
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((p) =>
      p.items
        .filter((i) => i.productId === product.id)
        .map((i) => ({ purchase: p, item: i })),
    );
  const salesHistory = state.sales
    .filter((s) => s.items.some((i) => i.productId === product.id))
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((s) => s.items.filter((i) => i.productId === product.id).map((i) => ({ sale: s, item: i })));
  const movements = state.movements
    .filter((m) => m.productId === product.id)
    .slice()
    .reverse();
  const totalPurchasedQty = purchaseHistory.filter((r) => r.purchase.status === 'active').reduce((a, r) => a + r.item.qty, 0);
  const totalPurchasedValue = purchaseHistory.filter((r) => r.purchase.status === 'active').reduce((a, r) => a + r.item.amount, 0);
  const totalSoldQty = salesHistory.filter((r) => r.sale.status === 'active').reduce((a, r) => a + r.item.qty, 0);
  const lastRate = lastPurchaseRate(state, product.id);

  const doAdjust = async (sign: 1 | -1) => {
    setError('');
    const qty = num(adjustQty);
    if (!(qty > 0)) return setError('Enter adjustment qty more than 0');
    try {
      await save.run(() =>
        setState(adjustStock(state, product.id, sign * qty, adjustReason.trim() || (sign > 0 ? 'Stock added manually' : 'Stock removed manually'))),
      );
      setAdjustQty('');
      setAdjustReason('');
      toast(sign > 0 ? `Stock added · ${product.name}` : `Stock removed · ${product.name}`);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  const doArchive = async () => {
    const ok = await confirm({
      title: `Remove "${product.name}"?`,
      message: 'It will disappear from the product list and new bills. Its purchase and sale history stays saved in old bills.',
      confirmLabel: 'Remove Product',
      danger: true,
    });
    if (!ok) return;
    setState(archiveProduct(state, product.id));
    toast('Product removed from list');
    go('products');
  };

  const purchaseThis = () => {
    const last = lastSupplierForProduct(state, product.id);
    go('purchase-new', undefined, {
      supplierName: last?.supplierName || '',
      items: [{
        label: productLabel(product),
        qty: String(suggestedReorderQty(product)),
        rate: last ? String(last.rate) : '',
      }],
    });
  };

  return (
    <div>
      <button className="back-link" onClick={() => go('products')}>← Products / Stock</button>
      <div className="page-head">
        <div>
          <h1>{product.name}</h1>
          <div className="sub">{[product.code, product.brand, product.category].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="btn-row">
          {product.stock <= product.lowStockQty && (
            <button className="btn" onClick={purchaseThis}>Purchase {suggestedReorderQty(product)} {product.unit}</button>
          )}
          <button className="btn secondary" onClick={() => setShowEdit(true)}>Edit</button>
          {isOwner && <button className="btn danger" onClick={doArchive}>Remove Product</button>}
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Current Stock</div>
          <div className="value">{product.stock} {product.unit}</div>
          <div className="note"><StockBadge p={product} /></div>
        </div>
        <div className="stat">
          <div className="label">Selling Price</div>
          <div className="value">{fmtMoney(product.sellingPrice)}</div>
          <div className="note">Per {product.unit}</div>
        </div>
        {isOwner && (
          <>
            <div className="stat">
              <div className="label">Avg Purchase Price</div>
              <div className="value">{product.avgCost > 0 ? fmtMoney(product.avgCost) : '-'}</div>
              <div className="note">Last bought at {lastRate !== null ? fmtMoney(lastRate) : '-'}</div>
            </div>
            <div className="stat">
              <div className="label">Stock Value</div>
              <div className="value">{fmtMoney(round2(product.stock * product.avgCost))}</div>
              <div className="note">Stock × avg purchase price</div>
            </div>
          </>
        )}
      </div>

      {isOwner && (
        <div className="card">
          <h2>Totals</h2>
          <div className="kv">
            <span className="k">Total purchased</span>
            <span>{totalPurchasedQty} {product.unit} · {fmtMoney(round2(totalPurchasedValue))}</span>
            <span className="k">Total sold</span>
            <span>{totalSoldQty} {product.unit}</span>
            <span className="k">Opening stock</span>
            <span>{product.openingStock} {product.unit} at {fmtMoney(product.openingCost)}</span>
            <span className="k">Low stock alert</span>
            <span>Below {product.lowStockQty} {product.unit}</span>
          </div>
        </div>
      )}

      {isOwner && (
        <div className="card">
          <h2>Stock Adjustment</h2>
          <p className="muted small">Use this for damaged goods, counting mistakes or stock found in godown. Every adjustment is recorded below.</p>
          {error && <div className="error-box">{error}</div>}
          <div className="form-grid">
            <Field label="Qty" helper={`Current stock: ${product.stock} ${product.unit}`}>
              <span className="input-wrap">
                <input className="input has-suffix" type="number" min="0" step="any" inputMode="decimal" value={adjustQty} onChange={(e) => setAdjustQty(e.target.value)} placeholder="0" />
                <span className="input-suffix">{product.unit}</span>
              </span>
            </Field>
            <Field label="Reason">
              <input className="input" value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} placeholder="e.g. 2 bags damaged" />
            </Field>
          </div>
          <div className="btn-row">
            <SaveButton phase={save.phase} label="+ Add Stock" type="button" onClick={() => doAdjust(1)} />
            <button className="btn danger" onClick={() => doAdjust(-1)} disabled={save.busy}>− Remove Stock</button>
          </div>
        </div>
      )}

      <div className="card">
        <h2>Purchase History</h2>
        {purchaseHistory.length === 0 && <p className="muted">No purchases recorded for this product yet.</p>}
        {purchaseHistory.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date</th><th>Supplier</th><th>Bill No</th><th className="num">Qty</th>{isOwner && <th className="num">Rate</th>}{isOwner && <th className="num">Amount</th>}</tr>
              </thead>
              <tbody>
                {purchaseHistory.map((r, i) => (
                  <tr key={i} className="clickable" onClick={() => go('purchase', r.purchase.id)}>
                    <td>{fmtDate(r.purchase.date)}{r.purchase.status === 'void' && <span className="badge red" style={{ marginLeft: 6 }}>VOID</span>}</td>
                    <td>{r.purchase.supplierName}</td>
                    <td>{r.purchase.billNo}</td>
                    <td className="num">{r.item.qty} {product.unit}</td>
                    {isOwner && <td className="num">{fmtMoney(r.item.rate)}</td>}
                    {isOwner && <td className="num">{fmtMoney(r.item.amount)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Sales History</h2>
        {salesHistory.length === 0 && <p className="muted">No sales recorded for this product yet.</p>}
        {salesHistory.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date</th><th>Bill No</th><th>Customer</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr>
              </thead>
              <tbody>
                {salesHistory.map((r, i) => (
                  <tr key={i} className="clickable" onClick={() => go('sale', r.sale.id)}>
                    <td>{fmtDate(r.sale.date)}{r.sale.status === 'void' && <span className="badge red" style={{ marginLeft: 6 }}>VOID</span>}</td>
                    <td>{r.sale.billNo}</td>
                    <td>{r.sale.customerName}</td>
                    <td className="num">{r.item.qty} {product.unit}</td>
                    <td className="num">{fmtMoney(r.item.rate)}</td>
                    <td className="num">{fmtMoney(r.item.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Stock Movement</h2>
        {movements.length === 0 && <p className="muted">No stock movement yet.</p>}
        {movements.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date</th><th>What happened</th><th className="num">Qty</th><th className="num">Stock after</th></tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td>{fmtDate(m.date)}</td>
                    <td>{m.ref}{m.note ? <span className="muted"> — {m.note}</span> : ''}</td>
                    <td className={`num ${m.qty >= 0 ? 'pos' : 'neg'}`}>{m.qty > 0 ? '+' : ''}{m.qty}</td>
                    <td className="num">{m.balanceAfter}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showEdit && <ProductFormModal ctx={ctx} product={product} onClose={() => setShowEdit(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------- shared bill pieces

interface ItemRow {
  label: string;
  qty: string;
  rate: string;
}

const productLabel = (p: Product) => (p.code ? `${p.name} (${p.code})` : p.name);

function resolveProduct(state: State, label: string): Product | undefined {
  const q = label.trim().toLowerCase();
  return state.products.find((p) => !p.archived && productLabel(p).toLowerCase() === q)
    || state.products.find((p) => !p.archived && p.name.toLowerCase() === q);
}

export interface BillPrefill {
  supplierName?: string;
  customerName?: string;
  customerPhone?: string;
  items?: ItemRow[];
  discount?: string;
}

function ProductPicker({
  ctx, mode, value, onPick, onType, autoFocus, inputId,
}: {
  ctx: Ctx;
  mode: 'purchase' | 'sale';
  value: string;
  onPick: (p: Product) => void;
  onType: (label: string) => void;
  autoFocus?: boolean;
  inputId: string;
}) {
  const { state, isOwner } = ctx;
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const products = state.products.filter((x) => !x.archived);
  const q = value.trim().toLowerCase();
  const matches = (q
    ? products.filter((x) =>
        x.name.toLowerCase().includes(q) || x.code.toLowerCase().includes(q) || x.brand.toLowerCase().includes(q))
    : products
  ).slice(0, 8);

  const pick = (prod: Product) => {
    onPick(prod);
    setOpen(false);
  };

  return (
    <div className="picker">
      <input
        id={inputId}
        className="input input-lg"
        value={value}
        autoFocus={autoFocus}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { onType(e.target.value); setOpen(true); setHighlight(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHighlight((h) => Math.min(h + 1, matches.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter' && open && matches[highlight]) { e.preventDefault(); pick(matches[highlight]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
        placeholder="Search product name or code…"
        autoComplete="off"
        aria-label="Product"
      />
      {open && matches.length > 0 && (
        <div className="picker-menu" role="listbox">
          {matches.map((prod, i) => (
            <button
              key={prod.id} type="button" role="option" aria-selected={i === highlight}
              className={`picker-item${i === highlight ? ' highlighted' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); pick(prod); }}
              onMouseEnter={() => setHighlight(i)}
            >
              <span className="picker-main">
                <span className="strong">{prod.name}</span>
                <span className="muted small">
                  {prod.code ? `${prod.code} · ` : ''}Stock {prod.stock} {prod.unit}
                  {mode === 'sale' && prod.stock <= 0 ? ' · Out of stock' : ''}
                </span>
              </span>
              <span className="picker-price">
                {mode === 'sale'
                  ? fmtMoney(prod.sellingPrice)
                  : isOwner && prod.avgCost > 0
                    ? <span className="muted small">avg {fmtMoney(prod.avgCost)}</span>
                    : ''}
              </span>
            </button>
          ))}
        </div>
      )}
      {open && q && matches.length === 0 && (
        <div className="picker-menu"><div className="picker-empty">No product matches “{value}”. Add it from Products first.</div></div>
      )}
    </div>
  );
}

function ItemRows({
  ctx,
  mode,
  rows,
  setRows,
  autoFocusFirst,
}: {
  ctx: Ctx;
  mode: 'purchase' | 'sale';
  rows: ItemRow[];
  setRows: (r: ItemRow[]) => void;
  autoFocusFirst?: boolean;
}) {
  const { state, isOwner } = ctx;

  const defaultRateFor = (product: Product): string => {
    if (mode === 'sale') return String(product.sellingPrice);
    if (!isOwner) return ''; // employee types rate from supplier bill; no cost history shown
    const last = lastPurchaseRate(state, product.id);
    if (last !== null) return String(last);
    return product.avgCost > 0 ? String(product.avgCost) : '';
  };

  const pickProduct = (i: number, product: Product) => {
    setRows(rows.map((r, idx) => (idx === i
      ? { label: productLabel(product), qty: r.qty || '1', rate: defaultRateFor(product) }
      : r)));
  };

  const update = (i: number, patch: Partial<ItemRow>) => {
    setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  };

  const stepQty = (i: number, delta: number) => {
    const current = num(rows[i].qty);
    const next = Math.max(round2(current + delta), 0);
    update(i, { qty: next === 0 ? '' : String(next) });
  };

  const addRow = (focus = true) => {
    setRows([...rows, { label: '', qty: '', rate: '' }]);
    if (focus) {
      window.setTimeout(() => document.getElementById(`item-product-${mode}-${rows.length}`)?.focus(), 60);
    }
  };

  return (
    <div>
      <div className="item-rows">
        {rows.map((row, i) => {
          const product = resolveProduct(state, row.label);
          const amount = round2(num(row.qty) * num(row.rate));
          const overStock = mode === 'sale' && product && num(row.qty) > product.stock;
          return (
            <div className="item-row" key={i}>
              <div className="field item-product">
                <label>Product {i + 1}</label>
                <ProductPicker
                  ctx={ctx} mode={mode} value={row.label}
                  inputId={`item-product-${mode}-${i}`}
                  autoFocus={autoFocusFirst && i === 0}
                  onPick={(prod) => pickProduct(i, prod)}
                  onType={(label) => update(i, { label })}
                />
                {product && !overStock && (
                  <span className="field-helper">
                    Stock available: {product.stock} {product.unit}
                    {mode === 'sale' && product.stock <= 0 ? ' — out of stock!' : ''}
                  </span>
                )}
                {overStock && (
                  <span className="field-error">Only {product!.stock} {product!.unit} in stock — reduce qty.</span>
                )}
                {row.label && !product && <span className="field-error">Pick a product from the list above.</span>}
              </div>
              <div className="field item-qty">
                <label>Qty{product ? ` (${product.unit})` : ''}</label>
                <span className="qty-stepper">
                  <button type="button" aria-label="Decrease qty" onClick={() => stepQty(i, -1)}>−</button>
                  <input
                    className="input" type="number" min="0" step="any" inputMode="decimal"
                    value={row.qty} onChange={(e) => update(i, { qty: e.target.value })} placeholder="0"
                    aria-label="Quantity"
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRow(); } }}
                  />
                  <button type="button" aria-label="Increase qty" onClick={() => stepQty(i, 1)}>+</button>
                </span>
              </div>
              <div className="field item-rate">
                <label>Rate</label>
                <MoneyInput value={row.rate} onChange={(v) => update(i, { rate: v })} ariaLabel="Rate" />
              </div>
              <div className="item-amount">
                <span className="item-amount-label">Amount</span>
                {fmtMoney(amount)}
              </div>
              <button
                type="button" className="remove-btn" aria-label="Remove item"
                onClick={() => setRows(rows.length > 1 ? rows.filter((_, idx) => idx !== i) : [{ label: '', qty: '', rate: '' }])}
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>
      <button type="button" className="btn secondary" onClick={() => addRow()}>
        + Add Item
      </button>
      <span className="muted small" style={{ marginLeft: 10 }}>Tip: press Enter in Qty to add the next item.</span>
    </div>
  );
}

function rowsToItems(ctx: Ctx, rows: ItemRow[]): { productId: string; qty: number; rate: number }[] {
  const filled = rows.filter((r) => r.label.trim() || r.qty || r.rate);
  if (filled.length === 0) throw new Error('Add at least one item');
  return filled.map((r) => {
    const product = resolveProduct(ctx.state, r.label);
    if (!product) throw new Error(`Select a product from the list (you typed "${r.label}")`);
    return { productId: product.id, qty: num(r.qty), rate: num(r.rate) };
  });
}

function TotalsBox({
  subtotal,
  discount,
  setDiscount,
  paid,
  setPaid,
}: {
  subtotal: number;
  discount: string;
  setDiscount: (v: string) => void;
  paid: string;
  setPaid: (v: string) => void;
}) {
  const [discMode, setDiscMode] = useState<'rs' | 'pct'>('rs');
  const [discText, setDiscText] = useState(discount);
  const total = round2(Math.max(subtotal - num(discount), 0));
  const due = round2(Math.max(total - num(paid), 0));

  // Keep % discount in sync as items change.
  useEffect(() => {
    if (discMode === 'pct' && discText) {
      setDiscount(String(discountAmount(subtotal, num(discText), 'pct')));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal, discMode, discText]);

  const onDiscChange = (v: string) => {
    setDiscText(v);
    setDiscount(v === '' ? '' : String(discountAmount(subtotal, num(v), discMode)));
  };

  const switchMode = (mode: 'rs' | 'pct') => {
    if (mode === discMode) return;
    if (mode === 'pct') {
      setDiscText(subtotal > 0 && num(discount) > 0 ? String(Math.round((num(discount) / subtotal) * 1000) / 10) : '');
    } else {
      setDiscText(discount);
    }
    setDiscMode(mode);
  };

  return (
    <div className="totals">
      <div className="t-row"><span>Subtotal</span><span>{fmtMoney(subtotal)}</span></div>
      <div className="t-row">
        <span>
          Discount
          <span className="disc-toggle" role="group" aria-label="Discount type">
            <button type="button" className={discMode === 'rs' ? 'active' : ''} onClick={() => switchMode('rs')}>₹</button>
            <button type="button" className={discMode === 'pct' ? 'active' : ''} onClick={() => switchMode('pct')}>%</button>
          </span>
        </span>
        {discMode === 'rs' ? (
          <MoneyInput value={discText} onChange={onDiscChange} ariaLabel="Discount in rupees" />
        ) : (
          <span className="input-wrap totals-input">
            <input
              className="input has-suffix" type="number" min="0" max="100" step="any" inputMode="decimal"
              value={discText} onChange={(e) => onDiscChange(e.target.value)} placeholder="0" aria-label="Discount percent"
            />
            <span className="input-suffix">%</span>
          </span>
        )}
      </div>
      {discMode === 'pct' && num(discount) > 0 && (
        <div className="t-row muted small"><span>Discount amount</span><span>-{fmtMoney(num(discount))}</span></div>
      )}
      <div className="t-row grand"><span>Total</span><span>{fmtMoney(total)}</span></div>
      <div className="t-row">
        <span>Paid now</span>
        <MoneyInput value={paid} onChange={setPaid} ariaLabel="Paid now" />
      </div>
      <div className="paid-quick">
        <button type="button" className="mini-chip" onClick={() => setPaid(String(total))}>Full</button>
        <button type="button" className="mini-chip" onClick={() => setPaid(String(round2(total / 2)))}>Half</button>
        <button type="button" className="mini-chip" onClick={() => setPaid('')}>Clear</button>
      </div>
      <div className="t-row">
        <span>Due</span>
        <span className={due > 0 ? 'neg strong' : 'pos strong'}>{due > 0 ? fmtMoney(due) : 'Fully paid ✓'}</span>
      </div>
    </div>
  );
}

function PaymentModal({
  ctx,
  partyType,
  party,
  bill,
  onClose,
}: {
  ctx: Ctx;
  partyType: 'supplier' | 'customer';
  party: Party;
  bill?: { id: string; billNo: string; due: number };
  onClose: () => void;
}) {
  const { state, setState, toast } = ctx;
  const summary = partySummaries(state, partyType).find((x) => x.party.id === party.id);
  const maxDue = bill ? bill.due : summary?.due || 0;
  const [amount, setAmount] = useState(String(maxDue || ''));
  const [mode, setMode] = useState('Cash');
  const [date, setDate] = useState(todayStr());
  const [error, setError] = useState('');
  const save = useSave();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await save.run(() =>
        setState(
          recordPayment(state, {
            partyType,
            partyId: party.id,
            amount: num(amount),
            mode,
            date,
            billId: bill?.id,
          }),
        ),
      );
      toast(partyType === 'supplier' ? `Payment recorded · ${party.name}` : `Payment received · ${party.name}`);
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <Modal title={partyType === 'supplier' ? `Pay ${party.name}` : `Receive from ${party.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <p className="muted" style={{ marginTop: 0 }}>
          {bill ? <>Due on bill <strong>{bill.billNo}</strong>: <strong>{fmtMoney(bill.due)}</strong></>
            : <>Total due: <strong>{fmtMoney(maxDue)}</strong> (oldest bills settled first)</>}
        </p>
        <Field label="Amount" helper={`Maximum ${fmtMoney(maxDue)}`}>
          <MoneyInput value={amount} onChange={setAmount} autoFocus ariaLabel="Payment amount" />
        </Field>
        <div className="paid-quick" style={{ marginBottom: 13 }}>
          <button type="button" className="mini-chip" onClick={() => setAmount(String(maxDue))}>Full due</button>
          <button type="button" className="mini-chip" onClick={() => setAmount(String(round2(maxDue / 2)))}>Half</button>
        </div>
        <div className="form-grid">
          <Field label="Payment mode" span2>
            <Segmented options={['Cash', 'UPI', 'Card', 'Bank Transfer']} value={mode} onChange={setMode} ariaLabel="Payment mode" />
          </Field>
          <DateField label="Date" value={date} onChange={setDate} />
        </div>
        <div className="btn-row">
          <SaveButton phase={save.phase} label="Save Payment" />
          <button className="btn secondary" type="button" onClick={onClose} disabled={save.busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function BillPayments({ ctx, billId }: { ctx: Ctx; billId: string }) {
  const payments = ctx.state.payments.filter((p) => p.billId === billId);
  if (payments.length === 0) return null;
  return (
    <div className="card">
      <h2>Payments for this bill</h2>
      {payments.map((p) => (
        <div key={p.id} className="list-row">
          <span>{fmtDate(p.date)} · {p.mode}{p.note ? ` · ${p.note}` : ''}</span>
          <span className="strong">{fmtMoney(p.amount)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Purchases

function Purchases({ ctx }: { ctx: Ctx }) {
  const { state, go } = ctx;
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const purchases = [...state.purchases]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((p) => !from || p.date >= from)
    .filter((p) => !to || p.date <= to)
    .filter((p) => {
      const q = search.trim().toLowerCase();
      return !q || p.supplierName.toLowerCase().includes(q) || p.billNo.toLowerCase().includes(q);
    });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Purchases</h1>
          <div className="sub">Stock bought from suppliers</div>
        </div>
        <button className="btn" onClick={() => go('purchase-new')}>+ New Purchase</button>
      </div>
      <div className="toolbar">
        <input className="input grow" placeholder="Search supplier or bill no…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
      </div>
      {purchases.length === 0 && (
        <EmptyState icon="⇤" title="No purchases found" sub="Stock you buy from suppliers will appear here."
          actionLabel="+ New Purchase" onAction={() => go('purchase-new')} />
      )}
      {purchases.length > 0 && (
        <div className="card" style={{ padding: '4px 16px' }}>
          {purchases.map((p) => {
            const due = billDue(state, p);
            return (
              <button key={p.id} className="list-row" onClick={() => go('purchase', p.id)}>
                <span>
                  <span className="strong">{p.supplierName}</span>{' '}
                  <DueBadge total={p.total} due={due} status={p.status} />
                  <br />
                  <span className="muted small">
                    {fmtDate(p.date)} · Bill {p.billNo} · {p.items.length} item{p.items.length === 1 ? '' : 's'}
                  </span>
                </span>
                <span className="strong">{fmtMoney(p.total)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PurchaseNew({ ctx, prefill }: { ctx: Ctx; prefill?: BillPrefill }) {
  const { state, user, setState, go, toast } = ctx;
  const [supplierName, setSupplierName] = useState(prefill?.supplierName || '');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [date, setDate] = useState(todayStr());
  const [billNo, setBillNo] = useState('');
  const [rows, setRows] = useState<ItemRow[]>(
    prefill?.items?.length ? prefill.items : [{ label: '', qty: '', rate: '' }],
  );
  const [discount, setDiscount] = useState(prefill?.discount || '');
  const [paid, setPaid] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [error, setError] = useState('');
  const save = useSave();

  const subtotal = round2(rows.reduce((a, r) => a + num(r.qty) * num(r.rate), 0));
  const total = round2(Math.max(subtotal - num(discount), 0));
  const due = round2(Math.max(total - num(paid), 0));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const items = rowsToItems(ctx, rows);
      const purchase = await save.run(() => {
        const result = addPurchase(state, {
          supplierName,
          supplierPhone,
          date,
          billNo,
          items,
          discount: num(discount),
          paid: paymentMode === 'Credit' && paid === '' ? 0 : num(paid),
          paymentMode,
          createdBy: user.username,
        });
        setState(result.state);
        return result.purchase;
      });
      toast(`Purchase saved · ${purchase.supplierName} — stock updated`);
      go('purchase', purchase.id);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <div className="bill-form-page">
      <button className="back-link" onClick={() => go('purchases')}>← Purchases</button>
      <div className="page-head">
        <div>
          <h1>New Purchase</h1>
          <div className="sub">Stock and average purchase price update automatically.</div>
        </div>
      </div>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <div className="card">
          <h2>Supplier &amp; Bill</h2>
          <div className="form-grid">
            <Field label="Supplier name" hint="type new name to add supplier">
              <input className="input input-lg" list="supplier-list" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="e.g. Patel Building Materials" required autoFocus={!prefill?.items?.length} />
              <datalist id="supplier-list">
                {state.suppliers.map((x) => <option key={x.id} value={x.name} />)}
              </datalist>
            </Field>
            <Field label="Supplier phone" hint="optional, for new supplier">
              <input className="input" type="tel" value={supplierPhone} onChange={(e) => setSupplierPhone(e.target.value)} placeholder="Phone number" />
            </Field>
            <DateField label="Purchase date" value={date} onChange={setDate} />
            <Field label="Supplier bill / invoice no">
              <input className="input" value={billNo} onChange={(e) => setBillNo(e.target.value)} placeholder="e.g. PB-1105" />
            </Field>
          </div>
        </div>
        <div className="card">
          <h2>Items Purchased</h2>
          <ItemRows ctx={ctx} mode="purchase" rows={rows} setRows={setRows} />
        </div>
        <div className="card">
          <Field label="Payment mode">
            <Segmented options={['Cash', 'UPI', 'Card', 'Credit', 'Bank Transfer']} value={paymentMode} onChange={setPaymentMode} ariaLabel="Payment mode" />
          </Field>
          <TotalsBox subtotal={subtotal} discount={discount} setDiscount={setDiscount} paid={paid} setPaid={setPaid} />
          <div className="btn-row" style={{ marginTop: 14 }}>
            <SaveButton phase={save.phase} label="Save Purchase" />
            <button className="btn secondary" type="button" onClick={() => go('purchases')} disabled={save.busy}>Cancel</button>
          </div>
        </div>
        <div className="sticky-total-bar">
          <span className="sticky-figures">
            <span>Total <strong>{fmtMoney(total)}</strong></span>
            <span className={due > 0 ? 'neg' : 'pos'}>{due > 0 ? `Due ${fmtMoney(due)}` : 'Fully paid'}</span>
          </span>
          <SaveButton phase={save.phase} label="Save Purchase" className="btn sticky-save" />
        </div>
      </form>
    </div>
  );
}

function PurchaseDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, confirm } = ctx;
  const [showPay, setShowPay] = useState(false);
  const [error, setError] = useState('');
  const purchase = state.purchases.find((p) => p.id === id);
  if (!purchase) {
    return <div className="empty"><p>Purchase not found.</p><button className="btn" onClick={() => go('purchases')}>Back to Purchases</button></div>;
  }
  const due = billDue(state, purchase);
  const supplier = state.suppliers.find((s) => s.id === purchase.supplierId);

  const doVoid = async () => {
    const ok = await confirm({
      title: 'Void this purchase?',
      message: 'Stock added by this purchase will be removed and the average purchase price will be recalculated.',
      confirmLabel: 'Void Purchase',
      danger: true,
    });
    if (!ok) return;
    setError('');
    try {
      setState(voidPurchase(state, purchase.id));
      toast('Purchase voided — stock reversed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not void purchase');
    }
  };

  const repeat = () => {
    go('purchase-new', undefined, {
      supplierName: purchase.supplierName,
      items: purchase.items.map((it) => {
        const prod = state.products.find((x) => x.id === it.productId);
        return { label: prod ? productLabel(prod) : it.productName, qty: String(it.qty), rate: String(it.rate) };
      }),
      discount: purchase.discount ? String(purchase.discount) : '',
    } satisfies BillPrefill);
  };

  return (
    <div>
      <button className="back-link" onClick={() => go('purchases')}>← Purchases</button>
      <div className="page-head">
        <div>
          <h1>{purchase.supplierName} {purchase.status === 'void' && <span className="badge red">VOID</span>}</h1>
          <div className="sub">{fmtDate(purchase.date)} · Supplier bill {purchase.billNo} · Entered by {purchase.createdBy}</div>
        </div>
        <div className="btn-row">
          {due > 0 && supplier && <button className="btn" onClick={() => setShowPay(true)}>Pay Supplier</button>}
          <button className="btn secondary" onClick={repeat}>↻ Repeat Purchase</button>
          {isOwner && purchase.status === 'active' && <button className="btn danger" onClick={doVoid}>Void Purchase</button>}
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      <div className="card">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {purchase.items.map((it, i) => (
                <tr key={i} className="clickable" onClick={() => go('product', it.productId)}>
                  <td>{it.productName}</td>
                  <td className="num">{it.qty}</td>
                  <td className="num">{fmtMoney(it.rate)}</td>
                  <td className="num">{fmtMoney(it.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="totals" style={{ marginTop: 12 }}>
          <div className="t-row"><span>Subtotal</span><span>{fmtMoney(purchase.subtotal)}</span></div>
          {purchase.discount > 0 && <div className="t-row"><span>Discount</span><span>-{fmtMoney(purchase.discount)}</span></div>}
          <div className="t-row grand"><span>Total</span><span>{fmtMoney(purchase.total)}</span></div>
          <div className="t-row"><span>Paid ({purchase.paymentMode})</span><span>{fmtMoney(round2(purchase.total - due))}</span></div>
          <div className="t-row"><span>Due</span><span className={due > 0 ? 'neg strong' : 'strong'}>{fmtMoney(due)}</span></div>
        </div>
      </div>
      <BillPayments ctx={ctx} billId={purchase.id} />
      {showPay && supplier && (
        <PaymentModal ctx={ctx} partyType="supplier" party={supplier} bill={{ id: purchase.id, billNo: purchase.billNo, due }} onClose={() => setShowPay(false)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Sales

function invoiceNode(state: State, sale: Sale, size: ReceiptSize = 'a4'): ReactNode {
  const cfg = state.settings;
  const due = billDue(state, sale);
  const thermal = size !== 'a4';
  return (
    <div className={`invoice receipt-${size}`}>
      <div className="inv-head">
        <h1>{cfg.shopName}</h1>
        {cfg.address && <div>{cfg.address}</div>}
        {cfg.phone && <div>Phone: {cfg.phone}</div>}
        {cfg.gstin && <div>GSTIN: {cfg.gstin}</div>}
      </div>
      <div className="inv-meta">
        <span><strong>Bill No:</strong> {sale.billNo}</span>
        <span><strong>Date:</strong> {fmtDate(sale.date)}</span>
      </div>
      <div style={{ marginBottom: 12 }}>
        <strong>Customer:</strong> {sale.customerName}
        {sale.customerPhone ? ` · ${sale.customerPhone}` : ''}
      </div>
      <table>
        <thead>
          <tr>{!thermal && <th>#</th>}<th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr>
        </thead>
        <tbody>
          {sale.items.map((it, i) => (
            <tr key={i}>
              {!thermal && <td>{i + 1}</td>}
              <td>{it.productName}</td>
              <td className="num">{it.qty}</td>
              <td className="num">{fmtMoney(it.rate)}</td>
              <td className="num">{fmtMoney(it.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="inv-totals">
        <div className="t-row"><span>Subtotal</span><span>{fmtMoney(sale.subtotal)}</span></div>
        {sale.discount > 0 && <div className="t-row"><span>Discount</span><span>-{fmtMoney(sale.discount)}</span></div>}
        <div className="t-row" style={{ fontWeight: 800, fontSize: 16 }}><span>Total</span><span>{fmtMoney(sale.total)}</span></div>
        <div className="t-row"><span>Paid ({sale.paymentMode})</span><span>{fmtMoney(round2(sale.total - due))}</span></div>
        {due > 0 && <div className="t-row"><span><strong>Due</strong></span><span><strong>{fmtMoney(due)}</strong></span></div>}
      </div>
      <div className="inv-foot">Thank you for your business!</div>
    </div>
  );
}

function Sales({ ctx }: { ctx: Ctx }) {
  const { state, go } = ctx;
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const sales = [...state.sales]
    .sort((a, b) => b.date.localeCompare(a.date) || b.billNo.localeCompare(a.billNo))
    .filter((s) => !from || s.date >= from)
    .filter((s) => !to || s.date <= to)
    .filter((s) => {
      const q = search.trim().toLowerCase();
      return !q || s.customerName.toLowerCase().includes(q) || s.billNo.toLowerCase().includes(q) || s.customerPhone.includes(q);
    });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Sales</h1>
          <div className="sub">Bills made for customers</div>
        </div>
        <button className="btn" onClick={() => go('sale-new')}>+ New Sale</button>
      </div>
      <div className="toolbar">
        <input className="input grow" placeholder="Search customer, bill no or phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
      </div>
      {sales.length === 0 && (
        <EmptyState icon="🧾" title="No sales found" sub="Bills you make for customers will appear here."
          actionLabel="+ New Sale" onAction={() => go('sale-new')} />
      )}
      {sales.length > 0 && (
        <div className="card" style={{ padding: '4px 16px' }}>
          {sales.map((s) => {
            const due = billDue(state, s);
            return (
              <button key={s.id} className="list-row" onClick={() => go('sale', s.id)}>
                <span>
                  <span className="strong">{s.billNo}</span> · {s.customerName}{' '}
                  <DueBadge total={s.total} due={due} status={s.status} />
                  <br />
                  <span className="muted small">
                    {fmtDate(s.date)} · {s.items.length} item{s.items.length === 1 ? '' : 's'} · {s.paymentMode}
                  </span>
                </span>
                <span className="strong">{fmtMoney(s.total)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SaleNew({ ctx, prefill }: { ctx: Ctx; prefill?: BillPrefill }) {
  const { state, user, setState, go, toast, printDoc } = ctx;
  const [customerName, setCustomerName] = useState(prefill?.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(prefill?.customerPhone || '');
  const [date, setDate] = useState(todayStr());
  const [rows, setRows] = useState<ItemRow[]>(
    prefill?.items?.length ? prefill.items : [{ label: '', qty: '', rate: '' }],
  );
  const [discount, setDiscount] = useState(prefill?.discount || '');
  const [paid, setPaid] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [error, setError] = useState('');
  const [sku, setSku] = useState('');
  const [skuError, setSkuError] = useState('');
  const save = useSave();

  const subtotal = round2(rows.reduce((a, r) => a + num(r.qty) * num(r.rate), 0));
  const total = round2(Math.max(subtotal - num(discount), 0));
  const due = round2(Math.max(total - num(paid), 0));
  const fastMoving = useMemo(() => fastMovingProducts(state, 6), [state]);
  const recents = useMemo(() => recentCustomers(state, 5), [state]);

  /** Tap-to-add: increments qty if the product is already on the bill. */
  const tapAdd = (product: Product) => {
    const label = productLabel(product);
    const existing = rows.findIndex((r) => resolveProduct(state, r.label)?.id === product.id);
    if (existing >= 0) {
      setRows(rows.map((r, i) => (i === existing ? { ...r, qty: String(num(r.qty) + 1) } : r)));
    } else {
      const emptyIdx = rows.findIndex((r) => !r.label.trim());
      const newRow = { label, qty: '1', rate: String(product.sellingPrice) };
      setRows(emptyIdx >= 0 ? rows.map((r, i) => (i === emptyIdx ? newRow : r)) : [...rows, newRow]);
    }
    setError('');
  };

  const skuAdd = () => {
    const code = sku.trim().toLowerCase();
    if (!code) return;
    const product = state.products.find(
      (x) => !x.archived && (x.code.toLowerCase() === code || x.name.toLowerCase() === code),
    );
    if (!product) {
      setSkuError(`No product with code “${sku.trim()}”. Check the code or search below.`);
      return;
    }
    setSkuError('');
    setSku('');
    tapAdd(product);
    toast(`${product.name} added`, 'info');
  };

  const doSave = async (andPrint: boolean) => {
    setError('');
    try {
      const items = rowsToItems(ctx, rows);
      const result = await save.run(() => {
        const r = addSale(state, {
          customerName,
          customerPhone,
          date,
          items,
          discount: num(discount),
          paid: paymentMode === 'Credit' && paid === '' ? 0 : num(paid),
          paymentMode,
          createdBy: user.username,
        });
        setState(r.state);
        return r;
      });
      toast(`Sale saved · ${result.sale.billNo}`);
      go('sale', result.sale.id);
      if (andPrint) printDoc(invoiceNode(result.state, result.sale, result.state.settings.receiptSize || 'a4'));
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <div className="bill-form-page">
      <button className="back-link" onClick={() => go('sales')}>← Sales</button>
      <div className="page-head">
        <div>
          <h1>New Sale / Bill</h1>
          <div className="sub">Tap fast-moving items or search — bill in seconds.</div>
        </div>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); doSave(false); }}>
        {error && <div className="error-box">{error}</div>}

        <div className="card">
          <h2>Fast-Moving Items <span className="muted small">— tap to add</span></h2>
          <div className="fast-grid">
            {fastMoving.map(({ product }) => {
              const inBill = rows.find((r) => resolveProduct(state, r.label)?.id === product.id);
              return (
                <button key={product.id} type="button" className="fast-item" onClick={() => tapAdd(product)}>
                  <span className="fast-name">{product.name}</span>
                  <span className="fast-meta">
                    {fmtMoney(product.sellingPrice)} · Stock {product.stock}
                    {inBill && num(inBill.qty) > 0 ? <span className="fast-count">× {inBill.qty} in bill</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="sku-row">
            <span className="input-wrap grow">
              <input
                className="input" value={sku} onChange={(e) => { setSku(e.target.value); setSkuError(''); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); skuAdd(); } }}
                placeholder="Type product code (e.g. CEM-50) and press Enter"
                aria-label="Quick add by product code" autoComplete="off"
              />
            </span>
            <button type="button" className="btn secondary" onClick={skuAdd}>Add by Code</button>
          </div>
          {skuError && <div className="field-error" style={{ marginTop: 6 }}>{skuError}</div>}
        </div>

        <div className="card">
          <h2>Customer</h2>
          {recents.length > 0 && (
            <div className="chip-row" style={{ marginBottom: 12 }}>
              <span className="muted small" style={{ alignSelf: 'center' }}>Recent:</span>
              {recents.map((c) => (
                <button
                  key={c.name} type="button"
                  className={`chip${customerName === c.name ? ' active' : ''}`}
                  onClick={() => { setCustomerName(c.name); setCustomerPhone(c.phone); }}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          <div className="form-grid">
            <Field label="Customer name" hint="leave empty for walk-in">
              <input className="input input-lg" list="customer-list" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-in customer" />
              <datalist id="customer-list">
                {state.customers.map((c) => <option key={c.id} value={c.name} />)}
              </datalist>
            </Field>
            <Field label="Customer phone" hint="for WhatsApp bill">
              <input className="input" type="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Phone number" />
            </Field>
            <DateField label="Sale date" value={date} onChange={setDate} />
            <Field label="Payment mode">
              <Segmented options={['Cash', 'UPI', 'Card', 'Credit', 'Bank Transfer']} value={paymentMode} onChange={setPaymentMode} ariaLabel="Payment mode" />
            </Field>
          </div>
        </div>

        <div className="card">
          <h2>Items</h2>
          <ItemRows ctx={ctx} mode="sale" rows={rows} setRows={setRows} />
        </div>

        <div className="card">
          <TotalsBox subtotal={subtotal} discount={discount} setDiscount={setDiscount} paid={paid} setPaid={setPaid} />
          {paid === '' && total > 0 && paymentMode !== 'Credit' && (
            <p className="muted small" style={{ textAlign: 'right' }}>
              Tip: tap <strong>Full</strong> above if the customer paid everything, else {fmtMoney(total)} shows as due.
            </p>
          )}
          <div className="btn-row" style={{ marginTop: 14 }}>
            <SaveButton phase={save.phase} label="Save Bill" />
            <SaveButton
              phase={save.phase} label="Save & Print" savingLabel="Saving…" savedLabel="Saved"
              className="btn secondary" type="button" onClick={() => doSave(true)}
            />
            <button className="btn secondary" type="button" onClick={() => go('sales')} disabled={save.busy}>Cancel</button>
          </div>
        </div>

        <div className="sticky-total-bar">
          <span className="sticky-figures">
            <span>Total <strong>{fmtMoney(total)}</strong></span>
            <span className={due > 0 ? 'neg' : 'pos'}>{due > 0 ? `Due ${fmtMoney(due)}` : 'Fully paid'}</span>
          </span>
          <SaveButton phase={save.phase} label="Save Bill" className="btn sticky-save" />
        </div>
      </form>
    </div>
  );
}

function SaleDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, printDoc, confirm } = ctx;
  const [showPay, setShowPay] = useState(false);
  const [error, setError] = useState('');
  const [receiptSize, setReceiptSize] = useState<ReceiptSize>(state.settings.receiptSize || 'a4');
  const sale = state.sales.find((s) => s.id === id);
  if (!sale) {
    return <div className="empty"><p>Sale not found.</p><button className="btn" onClick={() => go('sales')}>Back to Sales</button></div>;
  }
  const due = billDue(state, sale);
  const customer = sale.customerId ? state.customers.find((c) => c.id === sale.customerId) : undefined;
  const profit = isOwner
    ? round2(sale.total - sale.items.reduce((a, i) => a + i.qty * i.avgCost, 0))
    : null;

  const doVoid = async () => {
    const ok = await confirm({
      title: `Void bill ${sale.billNo}?`,
      message: 'Stock will be added back and this bill will not count in profit.',
      confirmLabel: 'Void Sale',
      danger: true,
    });
    if (!ok) return;
    setError('');
    try {
      setState(voidSale(state, sale.id));
      toast('Sale voided — stock added back');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not void sale');
    }
  };

  const shareText = billShareText(state, sale);
  const waLink = whatsappLink(sale.customerPhone, shareText);
  const copyBill = async () => {
    if (await copyText(shareText)) toast('Bill text copied — paste it anywhere');
    else toast('Could not copy bill text', 'error');
  };

  const repeat = () => {
    go('sale-new', undefined, {
      customerName: sale.customerName === 'Walk-in customer' ? '' : sale.customerName,
      customerPhone: sale.customerPhone,
      items: sale.items.map((it) => {
        const prod = state.products.find((x) => x.id === it.productId);
        return { label: prod ? productLabel(prod) : it.productName, qty: String(it.qty), rate: String(it.rate) };
      }),
      discount: sale.discount ? String(sale.discount) : '',
    } satisfies BillPrefill);
  };

  const chooseReceiptSize = (size: ReceiptSize) => {
    setReceiptSize(size);
    const next = clone(state);
    next.settings.receiptSize = size;
    setState(next);
  };

  return (
    <div>
      <button className="back-link" onClick={() => go('sales')}>← Sales</button>
      <div className="page-head">
        <div>
          <h1>Bill {sale.billNo} {sale.status === 'void' && <span className="badge red">VOID</span>}</h1>
          <div className="sub">
            {fmtDate(sale.date)} · {sale.customerName}
            {sale.customerPhone ? ` · ${sale.customerPhone}` : ''} · {sale.paymentMode} · by {sale.createdBy}
          </div>
        </div>
        <div className="btn-row">
          {waLink && sale.status === 'active' && (
            <a className="btn whatsapp-btn" href={waLink} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          )}
          <button className="btn secondary" onClick={copyBill}>Copy Bill Text</button>
          <span className="print-group">
            <select
              className="input print-size" value={receiptSize} aria-label="Print size"
              onChange={(e) => chooseReceiptSize(e.target.value as ReceiptSize)}
            >
              <option value="a4">A4 Invoice</option>
              <option value="80mm">80mm Receipt</option>
              <option value="58mm">58mm Receipt</option>
            </select>
            <button className="btn secondary" onClick={() => printDoc(invoiceNode(state, sale, receiptSize))}>Print</button>
          </span>
          {due > 0 && customer && <button className="btn" onClick={() => setShowPay(true)}>Receive Payment</button>}
          <button className="btn secondary" onClick={repeat}>↻ Repeat Bill</button>
          {isOwner && sale.status === 'active' && <button className="btn danger" onClick={doVoid}>Void Sale</button>}
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      {due > 0 && !customer && sale.status === 'active' && (
        <div className="info-box">This walk-in bill has {fmtMoney(due)} due. Next time, enter the customer name so dues can be tracked under Customers.</div>
      )}
      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th>
                {isOwner && <th className="num hide-mobile">Avg cost</th>}
                {isOwner && <th className="num">Profit</th>}
              </tr>
            </thead>
            <tbody>
              {sale.items.map((it, i) => (
                <tr key={i} className="clickable" onClick={() => go('product', it.productId)}>
                  <td>{it.productName}</td>
                  <td className="num">{it.qty}</td>
                  <td className="num">{fmtMoney(it.rate)}</td>
                  <td className="num">{fmtMoney(it.amount)}</td>
                  {isOwner && <td className="num hide-mobile">{fmtMoney(it.avgCost)}</td>}
                  {isOwner && (
                    <td className={`num ${it.amount - it.qty * it.avgCost >= 0 ? 'pos' : 'neg'}`}>
                      {fmtMoney(round2(it.amount - it.qty * it.avgCost))}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="totals" style={{ marginTop: 12 }}>
          <div className="t-row"><span>Subtotal</span><span>{fmtMoney(sale.subtotal)}</span></div>
          {sale.discount > 0 && <div className="t-row"><span>Discount</span><span>-{fmtMoney(sale.discount)}</span></div>}
          <div className="t-row grand"><span>Total</span><span>{fmtMoney(sale.total)}</span></div>
          <div className="t-row"><span>Paid</span><span>{fmtMoney(round2(sale.total - due))}</span></div>
          <div className="t-row"><span>Due</span><span className={due > 0 ? 'neg strong' : 'strong'}>{fmtMoney(due)}</span></div>
          {profit !== null && sale.status === 'active' && (
            <div className="t-row">
              <span>Profit on this bill (owner only)</span>
              <span className={`strong ${profit >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(profit)}</span>
            </div>
          )}
        </div>
      </div>
      <BillPayments ctx={ctx} billId={sale.id} />
      {showPay && customer && (
        <PaymentModal ctx={ctx} partyType="customer" party={customer} bill={{ id: sale.id, billNo: sale.billNo, due }} onClose={() => setShowPay(false)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Expenses

function ExpenseFormModal({ ctx, expenseId, onClose }: { ctx: Ctx; expenseId?: string; onClose: () => void }) {
  const { state, user, setState, toast } = ctx;
  const existing = expenseId ? state.expenses.find((e) => e.id === expenseId) : undefined;
  const [date, setDate] = useState(existing?.date || todayStr());
  const [category, setCategory] = useState(existing?.category || 'Transport');
  const [customCategory, setCustomCategory] = useState('');
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [paymentMode, setPaymentMode] = useState(existing?.paymentMode || 'Cash');
  const [note, setNote] = useState(existing?.note || '');
  const [error, setError] = useState('');
  const save = useSave();
  const knownCategories = [...new Set([...EXPENSE_CATEGORIES, ...state.expenses.map((e) => e.category)])];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalCategory = category === '__custom' ? customCategory.trim() : category;
    if (!finalCategory) return setError('Enter expense category');
    if (!(num(amount) > 0)) return setError('Enter an amount more than ₹0');
    setError('');
    try {
      await save.run(() => {
        if (existing) {
          setState(updateExpense(state, existing.id, { date, category: finalCategory, amount: num(amount), paymentMode, note: note.trim() }));
        } else {
          setState(addExpense(state, { date, category: finalCategory, amount: num(amount), paymentMode, note: note.trim(), createdBy: user.username }));
        }
      });
      toast(existing ? 'Expense updated' : `Expense added · ${finalCategory} ${fmtMoney(num(amount))}`);
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <Modal title={existing ? 'Edit Expense' : 'Add Expense'} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <div className="form-grid">
          <DateField label="Date" value={date} onChange={setDate} />
          <Field label="Category">
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {knownCategories.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="__custom">+ New category…</option>
            </select>
          </Field>
          {category === '__custom' && (
            <Field label="New category name">
              <input className="input" value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} placeholder="e.g. Loading charges" />
            </Field>
          )}
          <Field label="Amount">
            <MoneyInput value={amount} onChange={setAmount} autoFocus={!existing} ariaLabel="Expense amount" />
          </Field>
          <Field label="Payment mode">
            <Segmented options={['Cash', 'UPI', 'Card', 'Bank Transfer']} value={paymentMode} onChange={setPaymentMode} ariaLabel="Payment mode" />
          </Field>
          <Field label="Note" hint="optional">
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Tempo for delivery" />
          </Field>
        </div>
        <div className="btn-row">
          <SaveButton phase={save.phase} label={existing ? 'Save Changes' : 'Add Expense'} />
          <button className="btn secondary" type="button" onClick={onClose} disabled={save.busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function Expenses({ ctx, initialAdd = false }: { ctx: Ctx; initialAdd?: boolean }) {
  const { state, isOwner, setState, toast, confirm } = ctx;
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const [category, setCategory] = useState('All');
  const [showForm, setShowForm] = useState(initialAdd);
  const [editId, setEditId] = useState<string | null>(null);

  const categories = ['All', ...new Set(state.expenses.map((e) => e.category))];
  const expenses = [...state.expenses]
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((e) => !month || e.date.startsWith(month))
    .filter((e) => category === 'All' || e.category === category);
  const total = round2(expenses.reduce((a, e) => a + e.amount, 0));

  const doDelete = async (id: string) => {
    const ok = await confirm({
      title: 'Delete this expense?',
      message: 'It will be removed from expenses and profit calculations.',
      confirmLabel: 'Delete Expense',
      danger: true,
    });
    if (!ok) return;
    setState(deleteExpense(state, id));
    toast('Expense deleted');
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Expenses</h1>
          <div className="sub">Shop running costs</div>
        </div>
        <button className="btn" onClick={() => setShowForm(true)}>+ Add Expense</button>
      </div>
      <div className="toolbar">
        <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" />
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          {categories.map((c) => <option key={c} value={c}>{c === 'All' ? 'All categories' : c}</option>)}
        </select>
        <button className="chip" onClick={() => { setMonth(''); setCategory('All'); }}>Show all</button>
      </div>
      <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
        <div className="stat">
          <div className="label">Total Expenses Shown</div>
          <div className="value">{fmtMoney(total)}</div>
          <div className="note">{expenses.length} expense{expenses.length === 1 ? '' : 's'}</div>
        </div>
      </div>
      {expenses.length === 0 && (
        <EmptyState icon="✎" title="No expenses here" sub="Rent, salary, transport and other shop costs will appear here."
          actionLabel="+ Add Expense" onAction={() => setShowForm(true)} />
      )}
      {expenses.length > 0 && (
        <div className="card" style={{ padding: '4px 16px' }}>
          {expenses.map((e) => (
            <div key={e.id} className="list-row">
              <span>
                <span className="strong">{e.category}</span>
                {e.note ? <span className="muted"> · {e.note}</span> : ''}
                <br />
                <span className="muted small">{fmtDate(e.date)} · {e.paymentMode} · by {e.createdBy}</span>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="strong">{fmtMoney(e.amount)}</span>
                <button className="btn secondary small" onClick={() => setEditId(e.id)}>Edit</button>
                {isOwner && <button className="btn danger small" onClick={() => doDelete(e.id)}>Delete</button>}
              </span>
            </div>
          ))}
        </div>
      )}
      {showForm && <ExpenseFormModal ctx={ctx} onClose={() => setShowForm(false)} />}
      {editId && <ExpenseFormModal ctx={ctx} expenseId={editId} onClose={() => setEditId(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- Customers / Suppliers

function PartyFormModal({ ctx, type, onClose }: { ctx: Ctx; type: 'supplier' | 'customer'; onClose: () => void }) {
  const { state, setState, toast } = ctx;
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const save = useSave();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await save.run(() => setState(addParty(state, type, { name, phone: phone.trim(), address: address.trim() })));
      toast(type === 'supplier' ? `Supplier added · ${name.trim()}` : `Customer added · ${name.trim()}`);
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <Modal title={type === 'supplier' ? 'Add Supplier' : 'Add Customer'} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <Field label="Name">
          <input className="input input-lg" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder={type === 'supplier' ? 'e.g. Patel Building Materials' : 'e.g. Ramesh Contractor'} />
        </Field>
        <Field label="Phone" hint="for WhatsApp">
          <input className="input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile number" />
        </Field>
        <Field label="Address">
          <textarea className="input" value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
        </Field>
        <div className="btn-row">
          <SaveButton phase={save.phase} label="Save" />
          <button className="btn secondary" type="button" onClick={onClose} disabled={save.busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

function Parties({ ctx, type }: { ctx: Ctx; type: 'supplier' | 'customer' }) {
  const { state, go } = ctx;
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const summaries = partySummaries(state, type).filter((s) => {
    const q = search.trim().toLowerCase();
    return !q || s.party.name.toLowerCase().includes(q) || s.party.phone.includes(q);
  });
  const totalDue = round2(summaries.reduce((a, s) => a + s.due, 0));
  const title = type === 'supplier' ? 'Suppliers' : 'Customers';

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <div className="sub">
            {type === 'supplier' ? `Total to pay: ${fmtMoney(totalDue)}` : `Total to receive: ${fmtMoney(totalDue)}`}
          </div>
        </div>
        <button className="btn" onClick={() => setShowForm(true)}>+ Add {type === 'supplier' ? 'Supplier' : 'Customer'}</button>
      </div>
      <div className="toolbar">
        <input className="input grow" placeholder={`Search ${title.toLowerCase()}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {summaries.length === 0 && (
        <EmptyState
          icon={type === 'supplier' ? '◎' : '◉'} title={`No ${title.toLowerCase()} yet`}
          sub={`They are added automatically from ${type === 'supplier' ? 'purchases' : 'sales'}, or add one now.`}
          actionLabel={`+ Add ${type === 'supplier' ? 'Supplier' : 'Customer'}`} onAction={() => setShowForm(true)}
        />
      )}
      {summaries.length > 0 && (
        <div className="card" style={{ padding: '4px 16px' }}>
          {summaries.map((s) => (
            <button key={s.party.id} className="list-row" onClick={() => go(type, s.party.id)}>
              <span>
                <span className="strong">{s.party.name}</span>
                <br />
                <span className="muted small">
                  {s.party.phone || 'No phone'} · {s.billCount} bill{s.billCount === 1 ? '' : 's'} ·{' '}
                  {type === 'supplier' ? 'Purchased' : 'Sold'} {fmtMoney(s.totalBilled)}
                </span>
              </span>
              <span style={{ textAlign: 'right' }}>
                <span className={`strong ${s.due > 0 ? 'neg' : 'pos'}`}>{fmtMoney(s.due)}</span>
                <br />
                <span className="muted small">{s.due > 0 ? 'due' : 'all clear'}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {showForm && <PartyFormModal ctx={ctx} type={type} onClose={() => setShowForm(false)} />}
    </div>
  );
}

function PartyDetail({ ctx, type, id }: { ctx: Ctx; type: 'supplier' | 'customer'; id: string }) {
  const { state, go, toast } = ctx;
  const [showPay, setShowPay] = useState(false);
  const party = (type === 'supplier' ? state.suppliers : state.customers).find((p) => p.id === id);
  if (!party) {
    return <div className="empty"><p>Not found.</p><button className="btn" onClick={() => go(type === 'supplier' ? 'suppliers' : 'customers')}>Back</button></div>;
  }
  const summary = partySummaries(state, type).find((s) => s.party.id === party.id);
  const bills: (Purchase | Sale)[] = (
    type === 'supplier'
      ? state.purchases.filter((p) => p.supplierId === party.id)
      : state.sales.filter((s) => s.customerId === party.id)
  ).sort((a, b) => b.date.localeCompare(a.date));
  const payments = state.payments
    .filter((p) => p.partyType === type && p.partyId === party.id)
    .sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div>
      <button className="back-link" onClick={() => go(type === 'supplier' ? 'suppliers' : 'customers')}>
        ← {type === 'supplier' ? 'Suppliers' : 'Customers'}
      </button>
      <div className="page-head">
        <div>
          <h1>{party.name}</h1>
          <div className="sub">{[party.phone, party.address].filter(Boolean).join(' · ') || 'No contact details'}</div>
        </div>
        <div className="btn-row">
          {type === 'customer' && summary && summary.due > 0 && (() => {
            const reminder = dueReminderText(state, party.name, summary.due);
            const link = whatsappLink(party.phone, reminder);
            return link ? (
              <a className="btn whatsapp-btn" href={link} target="_blank" rel="noreferrer">WhatsApp Due Reminder</a>
            ) : (
              <button
                className="btn secondary"
                onClick={async () => {
                  if (await copyText(reminder)) toast('Reminder text copied — paste it anywhere');
                  else toast('Could not copy reminder', 'error');
                }}
              >
                Copy Due Reminder
              </button>
            );
          })()}
          {summary && summary.due > 0 && (
            <button className="btn" onClick={() => setShowPay(true)}>
              {type === 'supplier' ? 'Pay Supplier' : 'Receive Payment'}
            </button>
          )}
        </div>
      </div>

      <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <div className="stat">
          <div className="label">{type === 'supplier' ? 'Total Purchased' : 'Total Sold'}</div>
          <div className="value">{fmtMoney(summary?.totalBilled || 0)}</div>
        </div>
        <div className="stat">
          <div className="label">{type === 'supplier' ? 'Total Paid' : 'Total Received'}</div>
          <div className="value">{fmtMoney(summary?.totalPaid || 0)}</div>
        </div>
        <div className="stat">
          <div className="label">Balance Due</div>
          <div className={`value ${(summary?.due || 0) > 0 ? 'neg' : 'pos'}`}>{fmtMoney(summary?.due || 0)}</div>
        </div>
      </div>

      <div className="card">
        <h2>Bills</h2>
        {bills.length === 0 && <p className="muted">No bills yet.</p>}
        {bills.map((b) => {
          const due = billDue(state, b);
          return (
            <button key={b.id} className="list-row" onClick={() => go(type === 'supplier' ? 'purchase' : 'sale', b.id)}>
              <span>
                <span className="strong">Bill {b.billNo}</span>
                {b.status === 'void' && <span className="badge red" style={{ marginLeft: 8 }}>VOID</span>}
                <br />
                <span className="muted small">{fmtDate(b.date)}</span>{' '}
                <DueBadge total={b.total} due={due} status={b.status} />
              </span>
              <span className="strong">{fmtMoney(b.total)}</span>
            </button>
          );
        })}
      </div>

      <div className="card">
        <h2>Payments</h2>
        {payments.length === 0 && <p className="muted">No separate payments recorded yet (amounts paid at bill time are included above).</p>}
        {payments.map((p) => (
          <div key={p.id} className="list-row">
            <span>{fmtDate(p.date)} · {p.mode} · for bill {p.billNo}{p.note ? ` · ${p.note}` : ''}</span>
            <span className="strong">{fmtMoney(p.amount)}</span>
          </div>
        ))}
      </div>

      {showPay && <PaymentModal ctx={ctx} partyType={type} party={party} onClose={() => setShowPay(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------- Reports (owner)

function Reports({ ctx }: { ctx: Ctx }) {
  const { state, printDoc, toast } = ctx;
  const today = todayStr();
  const [preset, setPreset] = useState<'today' | 'week' | 'month' | 'custom'>('month');
  const [from, setFrom] = useState(today.slice(0, 8) + '01');
  const [to, setTo] = useState(today);

  const range = useMemo(() => {
    if (preset === 'today') return { from: today, to: today };
    if (preset === 'week') return { from: daysAgoStr(6), to: today };
    if (preset === 'month') return { from: today.slice(0, 8) + '01', to: today };
    return { from, to };
  }, [preset, from, to, today]);

  const pl = useMemo(() => profitLoss(state, range.from, range.to), [state, range]);
  const isProfit = pl.netProfit >= 0;
  const margin = pl.salesTotal > 0 ? Math.round((pl.grossProfit / pl.salesTotal) * 100) : 0;
  const closing = useMemo(() => dayClosing(state, today), [state, today]);
  const [chartSel, setChartSel] = useState<string | null>(null);
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const date = daysAgoStr(6 - i);
    const total = state.sales
      .filter((x) => x.status === 'active' && x.date === date)
      .reduce((a, x) => a + x.total, 0);
    const label = new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' });
    return { date, total: round2(total), label, isToday: i === 6 };
  });
  const maxBar = Math.max(...last7.map((d) => d.total), 1);
  const selDay = last7.find((d) => d.date === chartSel) || last7[6];

  const exportCsv = (kind: 'sales' | 'purchases' | 'expenses' | 'stock') => {
    if (kind === 'sales') {
      const rows: (string | number)[][] = [['Bill No', 'Date', 'Customer', 'Phone', 'Items', 'Subtotal', 'Discount', 'Total', 'Paid', 'Due', 'Mode', 'Status']];
      for (const s of state.sales.filter((x) => x.date >= range.from && x.date <= range.to)) {
        rows.push([s.billNo, s.date, s.customerName, s.customerPhone, s.items.map((i) => `${i.productName} x${i.qty}`).join('; '), s.subtotal, s.discount, s.total, round2(s.total - billDue(state, s)), billDue(state, s), s.paymentMode, s.status]);
      }
      download(`sales-${range.from}-to-${range.to}.csv`, toCsv(rows));
    } else if (kind === 'purchases') {
      const rows: (string | number)[][] = [['Supplier', 'Date', 'Bill No', 'Items', 'Subtotal', 'Discount', 'Total', 'Paid', 'Due', 'Mode', 'Status']];
      for (const p of state.purchases.filter((x) => x.date >= range.from && x.date <= range.to)) {
        rows.push([p.supplierName, p.date, p.billNo, p.items.map((i) => `${i.productName} x${i.qty} @${i.rate}`).join('; '), p.subtotal, p.discount, p.total, round2(p.total - billDue(state, p)), billDue(state, p), p.paymentMode, p.status]);
      }
      download(`purchases-${range.from}-to-${range.to}.csv`, toCsv(rows));
    } else if (kind === 'expenses') {
      const rows: (string | number)[][] = [['Date', 'Category', 'Amount', 'Mode', 'Note', 'Entered by']];
      for (const e of state.expenses.filter((x) => x.date >= range.from && x.date <= range.to)) {
        rows.push([e.date, e.category, e.amount, e.paymentMode, e.note, e.createdBy]);
      }
      download(`expenses-${range.from}-to-${range.to}.csv`, toCsv(rows));
    } else {
      const rows: (string | number)[][] = [['Product', 'Code', 'Category', 'Brand', 'Unit', 'Stock', 'Selling Price', 'Avg Purchase Price', 'Last Purchase Price', 'Stock Value']];
      for (const p of state.products.filter((x) => !x.archived)) {
        rows.push([p.name, p.code, p.category, p.brand, p.unit, p.stock, p.sellingPrice, p.avgCost, lastPurchaseRate(state, p.id) ?? '', round2(p.stock * p.avgCost)]);
      }
      download(`stock-${today}.csv`, toCsv(rows));
    }
  };

  const reportNode = (
    <div className="invoice receipt-a4">
      <div className="inv-head">
        <h1>{state.settings.shopName}</h1>
        <div>Profit &amp; Loss Report · {fmtDate(range.from)} to {fmtDate(range.to)}</div>
      </div>
      <table>
        <tbody>
          <tr><td>Total Sales ({pl.salesCount} bills)</td><td className="num">{fmtMoney(pl.salesTotal)}</td></tr>
          <tr><td>Cost of goods sold (at avg purchase price)</td><td className="num">-{fmtMoney(pl.cogs)}</td></tr>
          <tr><td><strong>Gross Profit</strong></td><td className="num"><strong>{fmtMoney(pl.grossProfit)}</strong></td></tr>
          <tr><td>Total Expenses</td><td className="num">-{fmtMoney(pl.expensesTotal)}</td></tr>
          <tr><td><strong>Net {isProfit ? 'Profit' : 'Loss'}</strong></td><td className="num"><strong>{fmtMoney(pl.netProfit)}</strong></td></tr>
          <tr><td>Total Purchases ({pl.purchasesCount})</td><td className="num">{fmtMoney(pl.purchasesTotal)}</td></tr>
          <tr><td>Stock Value (at avg purchase price)</td><td className="num">{fmtMoney(pl.stockValue)}</td></tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Profit &amp; Loss</h1>
          <div className="sub">{fmtDate(range.from)} to {fmtDate(range.to)}</div>
        </div>
        <button className="btn secondary" onClick={() => printDoc(reportNode)}>Print Report</button>
      </div>

      <div className="chip-row">
        {([['today', 'Today'], ['week', 'This Week'], ['month', 'This Month'], ['custom', 'Custom']] as const).map(([key, label]) => (
          <button key={key} className={`chip${preset === key ? ' active' : ''}`} onClick={() => setPreset(key)}>{label}</button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="toolbar">
          <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <span className="muted">to</span>
          <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </div>
      )}

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Total Sales</div>
          <div className="value">{fmtMoney(pl.salesTotal)}</div>
          <div className="note">{pl.salesCount} bills</div>
        </div>
        <div className="stat">
          <div className="label">Gross Profit</div>
          <div className={`value ${pl.grossProfit >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(pl.grossProfit)}</div>
          <div className="note">Sales − cost of goods ({fmtMoney(pl.cogs)}) · {margin}% margin</div>
        </div>
        <div className="stat">
          <div className="label">Total Expenses</div>
          <div className="value">{fmtMoney(pl.expensesTotal)}</div>
          <div className="note">Rent, salary, transport…</div>
        </div>
        <div className="stat" style={{ borderColor: isProfit ? '#bfe0cc' : '#efc7c2', background: isProfit ? 'var(--green-soft)' : 'var(--red-soft)' }}>
          <div className="label">Net {isProfit ? 'Profit' : 'Loss'}</div>
          <div className={`value ${isProfit ? 'pos' : 'neg'}`}>{fmtMoney(pl.netProfit)}</div>
          <div className="note">{isProfit ? 'You earned this after all expenses' : 'Loss in this period'}</div>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Total Purchases</div>
          <div className="value">{fmtMoney(pl.purchasesTotal)}</div>
          <div className="note">{pl.purchasesCount} purchases in period</div>
        </div>
        <div className="stat">
          <div className="label">Stock Value</div>
          <div className="value">{fmtMoney(pl.stockValue)}</div>
          <div className="note">At average purchase price</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head-row">
          <h2>Sales — Last 7 Days</h2>
          <span className="muted small">{selDay.isToday ? 'Today' : fmtDate(selDay.date)}: <strong>{fmtMoney(selDay.total)}</strong></span>
        </div>
        <div className="chart">
          {last7.map((d) => (
            <button
              type="button" className={`bar-col${chartSel === d.date ? ' selected' : ''}`} key={d.date}
              onClick={() => setChartSel(d.date)}
              title={`${fmtDate(d.date)}: ${fmtMoney(d.total)}`}
              aria-label={`${fmtDate(d.date)} sales ${fmtMoney(d.total)}`}
            >
              <span className="bar-value">{d.total > 0 ? fmtMoney(d.total) : ''}</span>
              <span
                className={`bar${d.isToday ? ' today' : ''}`}
                style={{ height: `${Math.max((d.total / maxBar) * 100, 2)}%` }}
              />
              <span className="bar-label">{d.isToday ? 'Today' : d.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="two-col">
        <div className="card">
          <h2>Top Products by Profit</h2>
          {pl.topProducts.length === 0 && <p className="muted">No sales in this period.</p>}
          {pl.topProducts.map((p) => (
            <div key={p.name} className="list-row">
              <span>
                <span className="strong">{p.name}</span>
                <br />
                <span className="muted small">Sold {p.qty} · Sales {fmtMoney(p.sales)}</span>
              </span>
              <span className={`strong ${p.profit >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(p.profit)}</span>
            </div>
          ))}
        </div>
        <div className="card">
          <h2>Category-wise Sales</h2>
          {pl.categorySales.length === 0 && <p className="muted">No sales in this period.</p>}
          {pl.categorySales.map((c) => (
            <div key={c.category} className="list-row">
              <span className="strong">{c.category}</span>
              <span className="strong">{fmtMoney(c.sales)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card day-closing">
        <div className="card-head-row">
          <h2>Day Closing — Today ({fmtDate(today)})</h2>
          <button
            className="btn secondary small"
            onClick={async () => {
              if (await copyText(dayClosingText(state, today))) toast('Day closing summary copied');
              else toast('Could not copy summary', 'error');
            }}
          >
            Copy Summary
          </button>
        </div>
        <div className="closing-grid">
          <div><span className="k">Sales ({closing.billsCount} bills)</span><span className="v">{fmtMoney(closing.salesTotal)}</span></div>
          <div><span className="k">Collection</span><span className="v">{fmtMoney(closing.collectionTotal)}</span></div>
          <div><span className="k">Expenses</span><span className="v">-{fmtMoney(closing.expensesTotal)}</span></div>
          <div><span className="k">Purchases paid</span><span className="v">-{fmtMoney(closing.purchasesPaid)}</span></div>
          <div className="closing-net">
            <span className="k">Net cash movement</span>
            <span className={`v ${closing.netCash >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(closing.netCash)}</span>
          </div>
        </div>
        <div className="collection-split">
          {['Cash', 'UPI', 'Card', 'Bank Transfer'].map((mode) => (
            <span key={mode} className="collection-chip">
              {mode} <strong>{fmtMoney(closing.collectionByMode[mode] || 0)}</strong>
            </span>
          ))}
          {closing.duesCreated > 0 && (
            <span className="collection-chip">New dues today <strong>{fmtMoney(closing.duesCreated)}</strong></span>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Download (CSV / Excel)</h2>
        <p className="muted small">Sales, purchases and expenses download for the selected period. Stock downloads current stock.</p>
        <div className="btn-row">
          <button className="btn secondary" onClick={() => exportCsv('sales')}>Sales CSV</button>
          <button className="btn secondary" onClick={() => exportCsv('purchases')}>Purchases CSV</button>
          <button className="btn secondary" onClick={() => exportCsv('expenses')}>Expenses CSV</button>
          <button className="btn secondary" onClick={() => exportCsv('stock')}>Stock CSV</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Users (owner)

function Users({ ctx }: { ctx: Ctx }) {
  const { state, user, setState, toast } = ctx;
  const [showAdd, setShowAdd] = useState(false);
  const [resetFor, setResetFor] = useState<User | null>(null);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const save = useSave();

  const addEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const uname = username.trim().toLowerCase();
    if (!name.trim() || !uname || password.length < 6) {
      return setError('Enter name, username and a password of at least 6 characters');
    }
    if (state.users.some((u) => u.username.toLowerCase() === uname)) {
      return setError('This username is already taken');
    }
    await save.run(() => {
      const next = clone(state);
      next.users.push({
        id: uid('user'),
        name: name.trim(),
        username: uname,
        passwordHash: hashPassword(password),
        role: 'employee',
        active: true,
      });
      setState(next);
    });
    setName(''); setUsername(''); setPassword('');
    setShowAdd(false);
    toast('Employee login created');
  };

  const toggleActive = (u: User) => {
    const next = clone(state);
    const target = next.users.find((x) => x.id === u.id);
    if (target) target.active = !target.active;
    setState(next);
    toast(target?.active ? `${u.name} activated` : `${u.name} deactivated`);
  };

  const doReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetFor) return;
    if (newPassword.length < 6) return setError('Password must be at least 6 characters');
    const targetName = resetFor.name;
    await save.run(() => {
      const next = clone(state);
      const target = next.users.find((x) => x.id === resetFor.id);
      if (target) target.passwordHash = hashPassword(newPassword);
      setState(next);
    });
    setResetFor(null);
    setNewPassword('');
    setError('');
    toast(`Password changed for ${targetName}`);
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <div className="sub">Owner sees everything. Employees cannot see cost price, profit, reports or settings.</div>
        </div>
        <button className="btn" onClick={() => setShowAdd(true)}>+ Add Employee</button>
      </div>
      <div className="card" style={{ padding: '4px 16px' }}>
        {state.users.map((u) => (
          <div key={u.id} className="list-row">
            <span>
              <span className="strong">{u.name}</span>{' '}
              <span className={`badge ${u.role === 'owner' ? 'green' : 'grey'}`}>{u.role}</span>{' '}
              {!u.active && <span className="badge red">deactivated</span>}
              <br />
              <span className="muted small">Username: {u.username}</span>
            </span>
            <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <button className="btn secondary small" onClick={() => { setResetFor(u); setError(''); }}>
                {u.id === user.id ? 'Change My Password' : 'Reset Password'}
              </button>
              {u.role === 'employee' && (
                <button className={`btn small ${u.active ? 'danger' : 'secondary'}`} onClick={() => toggleActive(u)}>
                  {u.active ? 'Deactivate' : 'Activate'}
                </button>
              )}
            </span>
          </div>
        ))}
      </div>

      {showAdd && (
        <Modal title="Add Employee Login" onClose={() => setShowAdd(false)}>
          <form onSubmit={addEmployee}>
            {error && <div className="error-box">{error}</div>}
            <Field label="Employee name">
              <input className="input input-lg" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="e.g. Raju Kumar" />
            </Field>
            <Field label="Username" hint="used for login">
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} required />
            </Field>
            <Field label="Password" hint="at least 6 characters">
              <input className="input" type="text" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            <div className="btn-row">
              <SaveButton phase={save.phase} label="Create Login" />
              <button className="btn secondary" type="button" onClick={() => setShowAdd(false)} disabled={save.busy}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {resetFor && (
        <Modal title={`New password for ${resetFor.name}`} onClose={() => setResetFor(null)}>
          <form onSubmit={doReset}>
            {error && <div className="error-box">{error}</div>}
            <Field label="New password" hint="at least 6 characters">
              <input className="input" type="text" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
            </Field>
            <div className="btn-row">
              <SaveButton phase={save.phase} label="Save Password" />
              <button className="btn secondary" type="button" onClick={() => setResetFor(null)} disabled={save.busy}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Settings (owner)

function Settings({ ctx }: { ctx: Ctx }) {
  const { state, setState, toast, go, confirm } = ctx;
  const [shopName, setShopName] = useState(state.settings.shopName);
  const [phone, setPhone] = useState(state.settings.phone);
  const [address, setAddress] = useState(state.settings.address);
  const [gstin, setGstin] = useState(state.settings.gstin);
  const [invoicePrefix, setInvoicePrefix] = useState(state.settings.invoicePrefix);
  const [defaultLowStock, setDefaultLowStock] = useState(String(state.settings.defaultLowStock));
  const [receiptSize, setReceiptSize] = useState<ReceiptSize>(state.settings.receiptSize || 'a4');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const save = useSave();

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) return setError('Shop name is required');
    setError('');
    await save.run(() => {
      const next = clone(state);
      next.settings = {
        ...next.settings,
        shopName: shopName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        gstin: gstin.trim().toUpperCase(),
        invoicePrefix: invoicePrefix.trim() || 'INV-',
        defaultLowStock: num(defaultLowStock),
        receiptSize,
      };
      setState(next);
    });
    toast('Settings saved');
  };

  const exportBackup = () => {
    const next = clone(state);
    next.settings.lastBackupAt = todayStr();
    next.settings.backupNudgeDismissedUntil = null;
    download(`hardware-store-backup-${todayStr()}.json`, JSON.stringify(next, null, 2), 'application/json');
    setState(next);
    toast('Backup downloaded — keep this file safe');
  };

  const importBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as State;
        if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.products) || !Array.isArray(parsed.users)) {
          setError('This file is not a valid backup of this system.');
          return;
        }
        void (async () => {
          const ok = await confirm({
            title: 'Restore this backup?',
            message: 'ALL current data will be replaced with the backup file. Download a backup of current data first if you are unsure.',
            confirmLabel: 'Restore Backup',
            danger: true,
          });
          if (!ok) return;
          setState(normalizeState(parsed));
          toast('Backup restored');
          go('dashboard');
        })();
      } catch {
        setError('Could not read this backup file.');
      }
    };
    reader.readAsText(file);
  };

  const resetDemo = async () => {
    const ok = await confirm({
      title: 'Reset to demo data?',
      message: 'All current products, bills and expenses will be replaced with sample data.',
      confirmLabel: 'Reset to Demo',
      danger: true,
    });
    if (!ok) return;
    setState(seedState());
    toast('Demo data restored');
    go('dashboard');
  };

  const clearAll = async () => {
    const ok = await confirm({
      title: 'Clear ALL data and start fresh?',
      message: 'Products, purchases, sales and expenses will be deleted. Logins and shop settings stay. Download a backup first if needed.',
      confirmLabel: 'Clear All Data',
      danger: true,
    });
    if (!ok) return;
    const fresh = emptyState();
    fresh.users = state.users;
    fresh.settings = {
      ...state.settings,
      nextBillSeq: 1,
      setupDismissed: false,
      lastBackupAt: null,
      backupNudgeDismissedUntil: null,
    };
    setState(fresh);
    toast('All data cleared — ready for real use');
    go('dashboard');
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="sub">Shop details shown on printed bills</div>
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}

      <form onSubmit={saveSettings}>
        <div className="card">
          <h2>Shop Details</h2>
          <div className="form-grid">
            <Field label="Shop name" span2>
              <input className="input input-lg" value={shopName} onChange={(e) => setShopName(e.target.value)} required autoFocus />
            </Field>
            <Field label="Phone">
              <input className="input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile number" />
            </Field>
            <Field label="GSTIN" hint="optional">
              <input className="input" value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="e.g. 27ABCDE1234F1Z5" />
            </Field>
            <Field label="Address" span2>
              <textarea className="input" value={address} onChange={(e) => setAddress(e.target.value)} rows={2} />
            </Field>
            <Field label="Invoice prefix" hint="bill numbers like INV-0001">
              <input className="input" value={invoicePrefix} onChange={(e) => setInvoicePrefix(e.target.value)} />
            </Field>
            <Field label="Default low-stock alert qty" helper="For new products">
              <input className="input" type="number" min="0" step="any" inputMode="decimal" value={defaultLowStock} onChange={(e) => setDefaultLowStock(e.target.value)} />
            </Field>
            <Field label="Bill print size" helper="A4 invoice or thermal receipt">
              <Segmented
                options={['A4 Invoice', '80mm Receipt', '58mm Receipt']}
                value={receiptSize === 'a4' ? 'A4 Invoice' : receiptSize === '80mm' ? '80mm Receipt' : '58mm Receipt'}
                onChange={(v) => setReceiptSize(v === 'A4 Invoice' ? 'a4' : v === '80mm Receipt' ? '80mm' : '58mm')}
                ariaLabel="Bill print size"
              />
            </Field>
          </div>
          <SaveButton phase={save.phase} label="Save Settings" />
        </div>
      </form>

      <div className="card">
        <h2>Backup &amp; Data</h2>
        <p className="muted small">
          Data is saved on this device/browser. Download a backup regularly, and before changing phone or computer.
          To use the same data on multiple devices, the Supabase cloud version is the next step (see README).
        </p>
        <p className="small">
          <strong>Last backup:</strong>{' '}
          {state.settings.lastBackupAt ? fmtDate(state.settings.lastBackupAt) : 'Never — download one now to be safe.'}
        </p>
        <div className="btn-row">
          <button className="btn secondary" onClick={exportBackup}>Download Backup (JSON)</button>
          <button className="btn secondary" onClick={() => fileRef.current?.click()}>Restore Backup</button>
          <input
            ref={fileRef} type="file" accept="application/json" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importBackup(f); e.target.value = ''; }}
          />
        </div>
      </div>

      <div className="card">
        <h2>Demo / Fresh Start</h2>
        <div className="btn-row">
          <button className="btn secondary" onClick={resetDemo}>Reset to Demo Data</button>
          <button className="btn danger" onClick={clearAll}>Clear All Data (Start Fresh)</button>
        </div>
      </div>
    </div>
  );
}
