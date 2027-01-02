import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  EXPENSE_CATEGORIES,
  UNITS,
  addEstimate,
  addExpense,
  addParty,
  addProduct,
  addPurchase,
  addSale,
  addSalesReturn,
  activeReturnsForSale,
  activeSalesReturns,
  applyCustomerAdvance,
  customerAdvance,
  deleteSalesReturn,
  netOrderTotal,
  orderReturnStatus,
  returnableLines,
  returnShareText,
  updateSalesReturn,
  adjustStock,
  archiveProduct,
  billDue,
  billShareText,
  cancelEstimate,
  deleteEstimate,
  deleteParty,
  deletePayment,
  deleteCategory,
  addCategory,
  categoryNameError,
  deletePurchase,
  deleteSale,
  estimateAgeDays,
  estimateRateChanges,
  estimateShareText,
  estimateStatus,
  renameCategory,
  renameUser,
  updateEstimate,
  updateParty,
  updatePayment,
  updatePurchase,
  updateSale,
  dayClosing,
  dayClosingText,
  discountAmount,
  dueReminderText,
  homeSummary,
  isLowStock,
  lowStockProducts,
  lowStockThreshold,
  allCategories,
  findPartyByPhone,
  normalizePartyPhone,
  parseProductCsv,
  importProducts,
  IMPORT_TEMPLATE,
  searchProducts,
  type ImportRow,
  type ImportSummary,
  lastSupplierForProduct,
  productDisplayName,
  DASH,
  lastPurchaseRates,
  partyDue,
  consumeLoadIssue,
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
  editOpeningCost,
  emptyState,
  fmtDate,
  fmtMoney,
  hashPassword,
  lastPurchaseRate,
  productByExactCode,
  purchaseRatePrefill,
  partySummaries,
  profitLoss,
  recordPayment,
  round2,
  saveSession,
  saveState,
  todayStr,
  uid,
  updateExpense,
  updateProduct,
  voidPurchase,
  voidSale,
  type Party,
  type Product,
  type ReceiptSize,
  type Estimate,
  type Purchase,
  type ReturnSettlement,
  type Sale,
  type SalesReturn,
  type State,
  type User,
} from './store';
import {
  backendConfig,
  createBackend,
  employeeBlockedOnThisDevice,
  newRequestId,
  plainError,
  type BackendApi,
  type DeviceSignals,
} from './backend';

function deviceSignals(): DeviceSignals {
  return {
    userAgent: navigator.userAgent || '',
    viewportWidth: window.innerWidth || 0,
    coarsePointer: typeof window.matchMedia === 'function'
      && window.matchMedia('(pointer: coarse)').matches,
    screenWidth: window.screen?.width || 0,
    screenHeight: window.screen?.height || 0,
  };
}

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
  mode: 'backend';
  /** Every write goes through the secure backend. */
  backend: BackendApi | null;
  /** Re-fetch shared data from the server (backend mode). Returns fresh state. */
  refresh: () => Promise<State>;
  go: (name: string, param?: string, data?: any) => void;
  setState: (s: State) => void;
  toast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  printDoc: (node: ReactNode) => void;
}

const num = (s: string) => {
  const clean = String(s || '').trim().replace(/^₹\s*/, '').replace(/,/g, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(clean)) return 0;
  const n = Number(clean);
  return Number.isFinite(n) ? n : 0;
};

const isValidNumberText = (s: string) =>
  s.trim() === '' || /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s.trim().replace(/^₹\s*/, '').replace(/,/g, ''));

// Global in-flight save guard: modal close / navigation / logout cannot
// interrupt a save and reopen the same form for a duplicate entry.
let mutationBusyCount = 0;
const mutationBusy = () => mutationBusyCount > 0;

function loadDraft<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function saveDraft(key: string, value: unknown) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}
function clearDraft(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* ignore */ }
}

const fmtQty = (n: number) =>
  Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);

function download(filename: string, content: string, type = 'text/csv') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const csvCell = (v: string | number) => {
  let text = String(v);
  // Neutralise spreadsheet formula injection from names/notes.
  if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};
const toCsv = (rows: (string | number)[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const guardedClose = () => {
    if (!mutationBusy()) onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') guardedClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  return (
    <div className="modal-backdrop" onClick={guardedClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={guardedClose} aria-label="Close">✕</button>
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
// ---------- Tally-style Enter navigation ----------
// Enter moves to the next field in every form (Shift+Enter back), so the
// counter can bill start-to-finish from the keyboard like in Tally.
type EnterField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;

function focusEnterField(el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (el instanceof HTMLInputElement && !['date', 'checkbox', 'radio', 'file'].includes(el.type)) {
    try { el.select(); } catch { /* number inputs in some browsers */ }
  }
}

function enterNavFields(scope: Element): EnterField[] {
  return Array.from(scope.querySelectorAll<EnterField>('input, select, textarea, [data-enter-field]')).filter((el) => {
    if ((el as HTMLButtonElement).disabled || (el as HTMLInputElement).readOnly) return false;
    if (el instanceof HTMLInputElement && ['hidden', 'file', 'checkbox', 'radio', 'button', 'submit'].includes(el.type)) return false;
    if (el.hasAttribute('data-enter-skip')) return false;
    return el.getClientRects().length > 0;
  });
}

function submitEnterScope(scope: Element) {
  if (scope instanceof HTMLFormElement) {
    const btn = scope.querySelector<HTMLButtonElement>('.save-btn:not([disabled]), button[type="submit"]:not([disabled])');
    scope.requestSubmit(btn || undefined);
  } else {
    scope.querySelector<HTMLButtonElement>('.save-btn:not([disabled])')?.click();
  }
}

/** Move focus one field forward/back from `from` within its form. */
function enterNavStep(from: HTMLElement, dir: 1 | -1): boolean {
  const scope = from.closest('form, [data-enter-scope]');
  if (!scope) return false;
  const fields = enterNavFields(scope);
  const idx = fields.indexOf(from as EnterField);
  const next = fields[idx + dir];
  if (next) { focusEnterField(next); return true; }
  if (dir === 1) {
    const saveBtn = scope.querySelector<HTMLButtonElement>('.save-btn:not([disabled])');
    if (saveBtn) { focusEnterField(saveBtn); return true; }
  }
  return false;
}

function useEnterNavigation() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (!target || !(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || target.hasAttribute('data-enter-field'))) return;
      if (target.closest('[data-enter-custom]')) return; // picker / code entry handle their own Enter
      const scope = target.closest('form, [data-enter-scope]');
      if (!scope) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (target instanceof HTMLTextAreaElement && !ctrl) return; // Enter = newline
      e.preventDefault();
      if (ctrl) { submitEnterScope(scope); return; }
      if (target.hasAttribute('data-enter-submit') && !e.shiftKey) { submitEnterScope(scope); return; }
      enterNavStep(target, e.shiftKey ? -1 : 1);
    };
    document.addEventListener('keydown', handler, true);
    return () => document.removeEventListener('keydown', handler, true);
  }, []);
}

function useSave() {
  const [phase, setPhase] = useState<SavePhase>('idle');
  const busyRef = useRef(false);
  const run = async <T,>(fn: () => T | Promise<T>): Promise<T> => {
    if (busyRef.current) throw new Error('__busy__');
    busyRef.current = true;
    mutationBusyCount += 1;
    setPhase('saving');
    await delay(reducedMotion() ? 0 : 30);
    try {
      // In backend mode this awaits the server: spinner stays until the
      // server confirms, and a failure shows an error — never fake success.
      const result = await fn();
      setPhase('saved');
      await delay(reducedMotion() ? 0 : 180);
      setPhase('idle');
      busyRef.current = false;
      mutationBusyCount = Math.max(0, mutationBusyCount - 1);
      return result;
    } catch (e) {
      setPhase('idle');
      busyRef.current = false;
      mutationBusyCount = Math.max(0, mutationBusyCount - 1);
      throw e;
    }
  };
  return { phase, busy: phase !== 'idle', run };
}

function SaveButton({
  phase, label, savingLabel = 'Saving…', savedLabel = 'Saved', className = 'btn', type = 'submit', onClick, disabled = false,
}: {
  phase: SavePhase; label: string; savingLabel?: string; savedLabel?: string;
  className?: string; type?: 'submit' | 'button'; onClick?: () => void; disabled?: boolean;
}) {
  return (
    <button
      className={`${className} save-btn phase-${phase}`} type={type} onClick={onClick}
      disabled={disabled || phase !== 'idle'} aria-live="polite"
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
  value, onChange, placeholder = '0', autoFocus, ariaLabel, inputId, dataField, enterCustom, onKeyDown,
}: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; ariaLabel?: string;
  inputId?: string; dataField?: string; enterCustom?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <span className="input-wrap">
      <span className="input-prefix">₹</span>
      <input
        id={inputId}
        className="input has-prefix" type="text" inputMode="decimal" autoComplete="off"
        value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        autoFocus={autoFocus} aria-label={ariaLabel}
        data-field={dataField} data-enter-custom={enterCustom || undefined}
        onKeyDown={onKeyDown}
      />
    </span>
  );
}

function Segmented({
  options, value, onChange, ariaLabel,
}: {
  options: string[]; value: string; onChange: (v: string) => void; ariaLabel?: string;
}) {
  const choose = (next: string, current: HTMLButtonElement) => {
    onChange(next);
    window.setTimeout(() => {
      const buttons = current.parentElement?.querySelectorAll<HTMLButtonElement>('button');
      buttons?.[options.indexOf(next)]?.focus();
    }, 0);
  };
  return (
    <div className="segmented" role="group" aria-label={ariaLabel || 'Choose'}>
      {options.map((o, i) => (
        <button
          key={o} type="button" className={value === o ? 'active' : ''}
          aria-pressed={value === o} onClick={() => onChange(o)}
          tabIndex={value === o ? 0 : -1}
          data-enter-field={value === o ? true : undefined}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const next = options[(i + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length];
            choose(next, e.currentTarget);
          }}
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
  if (status === 'deleted') return <span className="badge red">DELETED</span>;
  if (due <= 0) return <span className="badge green">Paid</span>;
  if (due < total) return <span className="badge amber">Part paid · {fmtMoney(due)} due</span>;
  return <span className="badge amber">{fmtMoney(due)} due</span>;
}

function StockBadge({ p, threshold }: { p: Product; threshold: number }) {
  if (p.stock <= 0) return <span className="badge red">Out of stock</span>;
  if (p.stock <= threshold) return <span className="badge amber">Low stock</span>;
  return <span className="badge green">In stock</span>;
}

// ---------------------------------------------------------------- App shell

// Secure backend only (see src/backend.ts). Without both Supabase env
// vars the app shows a setup screen — there is no demo login.
const backend: BackendApi | null =
  backendConfig.mode === 'backend' ? createBackend(backendConfig) : null;
const isBackendMode = backendConfig.mode === 'backend';

const VIEW_NAMES = new Set([
  'dashboard', 'more', 'products', 'product', 'purchases', 'purchase-new',
  'purchase', 'sales', 'estimates', 'estimate', 'sale-new', 'sale',
  'returns', 'return', 'return-new', 'return-edit',
  'expenses', 'customers', 'customer', 'suppliers', 'supplier',
  'reports', 'users', 'settings',
]);

function viewFromHash(): View {
  try {
    const raw = window.location.hash.replace(/^#\/?/, '');
    const [name, param] = raw.split('/');
    if (VIEW_NAMES.has(name)) {
      return { name, param: param ? decodeURIComponent(param) : undefined };
    }
  } catch { /* fall through */ }
  return { name: 'dashboard' };
}

function hashForView(view: View): string {
  return `#/${view.name}${view.param ? `/${encodeURIComponent(view.param)}` : ''}`;
}

function blankState(): State {
  const s = emptyState();
  s.users = [];
  s.settings = { ...s.settings, shopName: 'RTC Hardware', phone: '', address: '' };
  return s;
}

export default function App() {
  useEnterNavigation();
  const [state, setStateRaw] = useState<State>(() => blankState());
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [backendUser, setBackendUser] = useState<User | null>(null);
  const [backendPhase, setBackendPhase] = useState<
    'checking' | 'signed-out' | 'ready' | 'error'
  >('checking');
  const [backendError, setBackendError] = useState('');
  const [employeePhoneBlocked, setEmployeePhoneBlocked] = useState(false);
  const [initNonce, setInitNonce] = useState(0);
  const [view, setView] = useState<View>(() => viewFromHash());
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const [printNode, setPrintNode] = useState<ReactNode>(null);
  const [installPrompt, setInstallPrompt] = useState<Event | null>(null);
  const [booting, setBooting] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [searchOpen, setSearchOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    opts: ConfirmOptions; resolve: (v: boolean) => void; busy: boolean;
  } | null>(null);
  const backendUserRef = useRef<User | null>(null);
  backendUserRef.current = backendUser;
  const confirmRef = useRef<typeof confirmState>(null);
  confirmRef.current = confirmState;
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const loadIssueShown = useRef(false);

  const user = isBackendMode
    ? backendUser
    : state.users.find((u) => u.id === sessionId && u.active) || null;
  const isOwner = user?.role === 'owner';

  const toast = (msg: string, kind: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, msg, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3400);
  };

  useEffect(() => {
    if (loadIssueShown.current) return;
    const issue = consumeLoadIssue();
    if (issue) {
      loadIssueShown.current = true;
      toast(issue, 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Employee on a phone: sign out, clear everything, show the plain block screen. */
  const blockEmployeeOnPhone = async () => {
    await backend?.signOut().catch(() => undefined);
    setBackendUser(null);
    setStateRaw(blankState());
    setBackendPhase('signed-out');
    setEmployeePhoneBlocked(true);
  };

  /** Fetch the shared shop data from the server and replace local state. */
  const refreshSeq = useRef(0);
  const refresh = async (): Promise<State> => {
    const me = backendUserRef.current;
    if (!backend || !me) return state;
    const seq = ++refreshSeq.current;
    const fresh = await backend.fetchState(me);
    if (seq !== refreshSeq.current) return fresh; // a newer refresh wins
    const self = fresh.users.find((u) => u.id === me.id);
    if (!self || !self.active) {
      // Deactivated (or profile removed) while signed in: access ends now.
      await backend.signOut().catch(() => undefined);
      setBackendUser(null);
      setStateRaw(blankState());
      setBackendPhase('signed-out');
      toast('This login is deactivated. Ask the owner to activate it.', 'error');
      return fresh;
    }
    if (self.role !== me.role || self.name !== me.name) setBackendUser(self);
    setStateRaw(fresh);
    return fresh;
  };
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // Backend session restore on load.
  useEffect(() => {
    if (!backend) return;
    let cancelled = false;
    (async () => {
      setBackendPhase('checking');
      try {
        const me = await backend.currentUser();
        if (cancelled) return;
        if (!me) {
          setBackendPhase('signed-out');
          return;
        }
        if (employeeBlockedOnThisDevice(me.role, deviceSignals())) {
          // Existing employee session on a phone: no data loads, session ends.
          await blockEmployeeOnPhone();
          return;
        }
        const fresh = await backend.fetchState(me);
        if (cancelled) return;
        setBackendUser(me);
        setStateRaw(fresh);
        setBackendPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setBackendError(plainError(err));
        setBackendPhase('error');
      }
    })();
    return () => { cancelled = true; };
  }, [initNonce]);

  // Live updates: another device's bill appears here without reload.
  useEffect(() => {
    if (!backend || backendPhase !== 'ready') return;
    const unsubscribe = backend.subscribe(() => {
      refreshRef.current().catch(() => undefined);
    });
    const onFocus = () => refreshRef.current().catch(() => undefined);
    window.addEventListener('focus', onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener('focus', onFocus);
    };
  }, [backendPhase]);

  // If an employee session is open and the device becomes phone-sized
  // (rotate/resize), block + sign out. Owner sessions are untouched.
  useEffect(() => {
    if (!backendUser || backendUser.role !== 'employee') return;
    const check = () => {
      if (employeeBlockedOnThisDevice('employee', deviceSignals())) {
        void blockEmployeeOnPhone();
      }
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendUser]);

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
    const onPop = () => setView(viewFromHash());
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onPop);
    };
  }, []);

  useEffect(() => {
    const clearPrint = () => setPrintNode(null);
    window.addEventListener('afterprint', clearPrint);
    return () => window.removeEventListener('afterprint', clearPrint);
  }, []);

  useEffect(() => {
    if (confirmState) {
      window.setTimeout(() => confirmButtonRef.current?.focus(), 30);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') void answerConfirm(false);
      };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!confirmState]);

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
    // Backend mode never writes shop data to localStorage.
    if (!isBackendMode && !saveState(next)) {
      toast('Device storage is full — this change may not survive a refresh. Download a backup now.', 'error');
    }
  };

  const confirm = (opts: ConfirmOptions) => {
    if (confirmRef.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const next = { opts, resolve, busy: false };
      confirmRef.current = next;
      setConfirmState(next);
    });
  };

  const answerConfirm = async (value: boolean) => {
    const current = confirmRef.current;
    if (!current || current.busy) return;
    if (value) {
      const busyState = { ...current, busy: true };
      confirmRef.current = busyState;
      setConfirmState(busyState);
      await delay(reducedMotion() ? 30 : 180);
    }
    confirmRef.current = null;
    setConfirmState(null);
    current.resolve(value);
  };

  const go = (name: string, param?: string, data?: any) => {
    if (mutationBusy()) {
      toast('Saving… please wait a moment.', 'info');
      return;
    }
    const next = { name, param, data };
    setView(next);
    const hash = hashForView(next);
    if (window.location.hash !== hash) {
      window.history.pushState({ view: name, param }, '', hash);
    }
  };

  const printDoc = (node: ReactNode) => {
    setPrintNode(node);
    window.setTimeout(() => {
      window.print();
      // afterprint clears in most browsers; fallback so Ctrl+P later
      // does not reprint a stale order.
      window.setTimeout(() => setPrintNode(null), 1500);
    }, 80);
  };

  const logout = async () => {
    if (mutationBusy()) {
      toast('Saving… please wait a moment.', 'info');
      return;
    }
    clearDraft('rtc-draft-sale');
    clearDraft('rtc-draft-purchase');
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_SHOP_CACHE' });
    } catch { /* ignore */ }
    if (backend) {
      await backend.signOut().catch(() => undefined);
      setBackendUser(null);
      setStateRaw(blankState());
      setBackendPhase('signed-out');
    } else {
      setSessionId(null);
      saveSession(null);
    }
    setView({ name: 'dashboard' });
    window.history.replaceState({}, '', '#/dashboard');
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
      {!online && (
        <div className="offline-pill">
          {isBackendMode
            ? '● Offline — saving needs internet connection'
            : '● Offline — data saved on this device'}
        </div>
      )}
      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            <span className="toast-ico">{t.kind === 'error' ? '!' : t.kind === 'info' ? 'i' : '✓'}</span>
            {t.msg}
          </div>
        ))}
      </div>
      {confirmState && (
        <div className="modal-backdrop" onClick={() => { if (!confirmState.busy) void answerConfirm(false); }}>
          <div className="modal confirm-modal" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label={confirmState.opts.title}>
            <div className={`confirm-ico${confirmState.opts.danger ? ' danger' : ''}`}>{confirmState.opts.danger ? '!' : '?'}</div>
            <h2>{confirmState.opts.title}</h2>
            <p className="confirm-msg">{confirmState.opts.message}</p>
            <div className="btn-row confirm-actions">
              <button className="btn secondary" onClick={() => void answerConfirm(false)} disabled={confirmState.busy}>Cancel</button>
              <button
                ref={confirmButtonRef}
                className={`btn${confirmState.opts.danger ? ' danger-solid' : ''}`}
                onClick={() => void answerConfirm(true)} disabled={confirmState.busy}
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

  if (backendConfig.mode === 'misconfigured' || backendConfig.mode === 'unconfigured') {
    return (
      <>
        <div className="login-wrap">
          <div className="login-card">
            <div className="login-mark">!</div>
            <h1>Backend not configured</h1>
            <p className="sub">
              Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel
              (Settings → Environment Variables) and redeploy.
              See supabase/SETUP.md.
            </p>
          </div>
        </div>
        {overlays}
      </>
    );
  }

  if (isBackendMode && backendPhase === 'checking') {
    return (
      <>
        <div className="login-wrap">
          <div className="login-card">
            <div className="login-mark">H</div>
            <h1>RTC Hardware</h1>
            <p className="sub">Connecting to your shop data…</p>
            <div className="boot-bar"><span /></div>
          </div>
        </div>
        {overlays}
      </>
    );
  }

  if (isBackendMode && backendPhase === 'error') {
    return (
      <>
        <div className="login-wrap">
          <div className="login-card">
            <div className="login-mark">!</div>
            <h1>Could not load shop data</h1>
            <div className="error-box">{backendError}</div>
            <p className="sub">
              Your data is safe on the server. Check internet connection and try again.
            </p>
            <div className="btn-row">
              <button className="btn" onClick={() => setInitNonce((n) => n + 1)}>Try Again</button>
              <button
                className="btn secondary"
                onClick={async () => {
                  await backend?.signOut().catch(() => undefined);
                  setBackendUser(null);
                  setBackendPhase('signed-out');
                }}
              >
                Back to Login
              </button>
            </div>
          </div>
        </div>
        {overlays}
      </>
    );
  }

  if (!user && employeePhoneBlocked) {
    return (
      <>
        <div className="login-wrap">
          <div className="login-card">
            <div className="login-mark">R</div>
            <h1>RTC Hardware</h1>
            <p className="sub">Employee login works on the shop computer only.</p>
            <button className="btn" onClick={() => setEmployeePhoneBlocked(false)}>
              Back to Login
            </button>
          </div>
        </div>
        {overlays}
      </>
    );
  }

  if (!user) {
    return (
      <>
        <Login
          shopName="RTC Hardware"
          onBackendLogin={async (password) => {
            if (!backend) throw new Error('Backend is not configured.');
            const me = await backend.signIn(password);
            if (employeeBlockedOnThisDevice(me.role, deviceSignals())) {
              // Valid employee password on a phone: sign straight back out,
              // load no shop data, show the computer-only screen.
              await blockEmployeeOnPhone();
              throw new Error('__employee_phone__');
            }
            const fresh = await backend.fetchState(me);
            setBackendUser(me);
            setStateRaw(fresh);
            setBackendPhase('ready');
            return me;
          }}
          onLogin={(u) => {
            setView({ name: 'dashboard' });
            toast(['Shop', 'Counter'].includes(u.name.split(' ')[0]) ? 'Welcome back' : `Welcome back, ${u.name.split(' ')[0]}`, 'info');
          }}
        />
        {overlays}
      </>
    );
  }

  const ctx: Ctx = {
    state, user, isOwner,
    mode: 'backend',
    backend,
    refresh,
    go, setState, toast, confirm, printDoc,
  };

  const navItems: { name: string; label: string; icon: string; ownerOnly?: boolean }[] = [
    { name: 'dashboard', label: 'Dashboard', icon: '⌂' },
    { name: 'products', label: 'Products / Stock', icon: '▦' },
    { name: 'sale-new', label: 'New Order', icon: '🧾' },
    { name: 'sales', label: 'Orders', icon: '₹' },
    { name: 'returns', label: 'Sales Returns', icon: '↩' },
    { name: 'estimates', label: 'Estimates', icon: '✧' },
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
    : view.name === 'sale' || view.name === 'return-new' ? 'sales'
    : view.name === 'return' || view.name === 'return-edit' ? 'returns'
    : view.name === 'estimate' ? 'estimates'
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
          <div className="role">{user.role === 'owner' ? 'Owner' : 'Employee'}</div>
          <button className="logout-btn" onClick={logout}>Logout</button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <div className="brand-name">{state.settings.shopName}</div>
            <div className="who">{user.name} · {user.role === 'owner' ? 'Owner' : 'Employee'}</div>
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
          <span className="bn-ico">+</span>Order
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
    !!query && parts.some((x) => (x || '').toLowerCase().includes(query));

  const products = state.products.filter((p) => !p.archived && match(p.name, p.code, p.brand, p.category)).slice(0, 5);
  const customers = state.customers.filter((c) => match(c.name, c.phone)).slice(0, 4);
  const suppliers = state.suppliers.filter((c) => match(c.name, c.phone)).slice(0, 4);
  const sales = [...state.sales].sort((a, b) => b.date.localeCompare(a.date))
    .filter((x) => x.status !== 'deleted')
    .filter((x) => match(x.billNo, x.customerName, x.customerPhone)).slice(0, 4);
  const estimates = [...(state.estimates || [])].sort((a, b) => b.date.localeCompare(a.date))
    .filter((x) => match(x.estimateNo, x.customerName, x.customerPhone)).slice(0, 4);
  const purchases = [...state.purchases].sort((a, b) => b.date.localeCompare(a.date))
    .filter((x) => x.status !== 'deleted')
    .filter((x) => match(x.billNo, x.supplierName)).slice(0, 4);
  const returns = [...activeSalesReturns(state)].sort((a, b) => b.date.localeCompare(a.date))
    .filter((x) => match(x.returnNo, x.billNo, x.customerName, x.customerPhone)).slice(0, 4);
  const nothing = query && !products.length && !customers.length && !suppliers.length && !sales.length && !estimates.length && !purchases.length && !returns.length;

  const jump = (name: string, param?: string) => { onClose(); go(name, param); };
  const firstResult = products[0]
    ? () => jump('product', products[0].id)
    : customers[0] ? () => jump('customer', customers[0].id)
    : suppliers[0] ? () => jump('supplier', suppliers[0].id)
    : sales[0] ? () => jump('sale', sales[0].id)
    : estimates[0] ? () => jump('estimate', estimates[0].id)
    : purchases[0] ? () => jump('purchase', purchases[0].id)
    : returns[0] ? () => jump('return', returns[0].id)
    : null;

  return (
    <div className="modal-backdrop search-backdrop" onClick={onClose}>
      <div className="modal search-modal" onClick={(e) => e.stopPropagation()}>
        <div className="search-box">
          <span className="search-ico">⌕</span>
          <input
            autoFocus value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Search product, customer, estimate or order no…"
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter' && firstResult) { e.preventDefault(); firstResult(); }
            }}
            aria-label="Global search"
          />
          <button className="icon-btn" onClick={onClose} aria-label="Close search">✕</button>
        </div>
        <div className="search-results">
          {!query && <p className="muted small search-hint">Type a product name or code, a customer, or an order number like ORD-0012.</p>}
          {nothing && <EmptyState icon="⌕" title="Nothing found" sub={`No matches for “${q}”. Check the spelling or try a code.`} />}
          {products.length > 0 && (
            <>
              <div className="search-group">Products</div>
              {products.map((p) => (
                <button key={p.id} className="list-row" onClick={() => jump('product', p.id)}>
                  <span><span className="strong">{productDisplayName(p)}</span><br /><span className="muted small">{p.code || DASH} · Stock {p.stock} {p.unit}</span></span>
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
              <div className="search-group">Orders</div>
              {sales.map((x) => (
                <button key={x.id} className="list-row" onClick={() => jump('sale', x.id)}>
                  <span><span className="strong">{x.billNo}</span> · {x.customerName}<br /><span className="muted small">{fmtDate(x.date)}</span></span>
                  <span className="strong">{fmtMoney(x.total)}</span>
                </button>
              ))}
            </>
          )}
          {estimates.length > 0 && (
            <>
              <div className="search-group">Estimates</div>
              {estimates.map((x) => (
                <button key={x.id} className="list-row" onClick={() => jump('estimate', x.id)}>
                  <span><span className="strong">{x.estimateNo}</span> · {x.customerName}<br /><span className="muted small">{x.customerPhone} · {fmtDate(x.date)}</span></span>
                  <span className="strong">{fmtMoney(x.total)}</span>
                </button>
              ))}
            </>
          )}
          {returns.length > 0 && (
            <>
              <div className="search-group">Sales Returns</div>
              {returns.map((x) => (
                <button key={x.id} className="list-row" onClick={() => jump('return', x.id)}>
                  <span><span className="strong">{x.returnNo}</span> · {x.customerName}<br /><span className="muted small">against Order {x.billNo} · {fmtDate(x.date)}</span></span>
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
    case 'estimates': return <Estimates ctx={ctx} />;
    case 'estimate': return <EstimateDetail ctx={ctx} id={view.param || ''} />;
    case 'sale-new': return <SaleNew ctx={ctx} prefill={view.data} />;
    case 'sale': return <SaleDetail ctx={ctx} id={view.param || ''} />;
    case 'returns': return <SalesReturns ctx={ctx} />;
    case 'return': return <ReturnDetail ctx={ctx} id={view.param || ''} />;
    case 'return-new': return <ReturnForm ctx={ctx} saleId={view.param || ''} />;
    case 'return-edit': return <ReturnForm ctx={ctx} returnId={view.param || ''} />;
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

function Login({
  shopName, onLogin, onBackendLogin,
}: {
  shopName: string;
  onLogin: (u: User) => void;
  onBackendLogin: (password: string) => Promise<User>;
}) {
  // Password-only login, as the client asked: one password field, no id.
  // The owner password opens the owner side, the employee password opens
  // the employee side (see signInPasswordOnly in backend.ts).
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const save = useSave();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const u = await save.run(() => onBackendLogin(password));
      onLogin(u);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__' && err.message !== '__employee_phone__') {
        setError(err.message);
        window.setTimeout(() => document.getElementById('login-password')?.focus(), 30);
      }
    }
  };

  return (
    <div className="login-wrap">
      <form className={`login-card${error ? ' shake' : ''}`} onSubmit={submit}>
        <div className="login-mark">{(shopName || 'H').trim().charAt(0).toUpperCase()}</div>
        <h1>{shopName}</h1>
        <p className="sub">Enter your password to open the shop system.</p>
        {error && <div className="error-box">{error}</div>}
        <Field label="Password">
          <span className="input-wrap">
            <input
              id="login-password"
              className="input input-lg has-suffix" type={showPassword ? 'text' : 'password'}
              value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password" placeholder="Enter password" required autoFocus
              data-enter-submit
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
  const { state, isOwner, go, setState, toast, user, backend, refresh } = ctx;
  const simpleHome = useSimpleHome();
  const today = todayStr();
  const [chartSel, setChartSel] = useState<string | null>(null);
  const todaySales = state.sales.filter((x) => x.status === 'active' && x.date === today);
  const todayPurchases = state.purchases.filter((x) => x.status === 'active' && x.date === today);
  const todayExpenses = state.expenses.filter((e) => e.date === today);
  const returnsToday = round2(activeSalesReturns(state)
    .filter((r) => r.date === today).reduce((a, r) => a + r.total, 0));
  const salesToday = round2(todaySales.reduce((a, x) => a + x.total, 0) - returnsToday);
  const purchasesToday = round2(todayPurchases.reduce((a, x) => a + x.total, 0));
  const expensesToday = round2(todayExpenses.reduce((a, e) => a + e.amount, 0));
  const plToday = useMemo(() => profitLoss(state, today, today), [state, today]);
  const margin = salesToday > 0 ? Math.round((plToday.grossProfit / salesToday) * 100) : 0;
  const threshold = lowStockThreshold(state);
  const lowStock = lowStockProducts(state);
  const receivable = round2(partySummaries(state, 'customer').reduce((a, x) => a + x.due, 0));
  const payable = round2(partySummaries(state, 'supplier').reduce((a, x) => a + x.due, 0));
  const stockValue = round2(state.products.filter((x) => !x.archived).reduce((a, x) => a + x.stock * x.avgCost, 0));

  const hour = new Date().getHours();
  const greetingBase = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = user.name.split(' ')[0];
  const greeting = ['Shop', 'Counter'].includes(firstName) ? greetingBase : `${greetingBase}, ${firstName}`;

  const last7 = Array.from({ length: 7 }, (_, i) => {
    const date = daysAgoStr(6 - i);
    const total = state.sales
      .filter((x) => x.status === 'active' && x.date === date)
      .reduce((a, x) => a + x.total, 0)
      - activeSalesReturns(state)
        .filter((r) => r.date === date)
        .reduce((a, r) => a + r.total, 0);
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
  const dismissSetup = async () => {
    try {
      if (backend) {
        await backend.updateSettings({ setupDismissed: true });
        await refresh();
      } else {
        const next = clone(state);
        next.settings.setupDismissed = true;
        setState(next);
      }
    } catch (err) {
      toast(plainError(err), 'error');
    }
  };

  // Backup reminder (owner): never backed up or older than 14 days.
  const lastBackup = state.settings.lastBackupAt;
  const backupAgeDays = lastBackup
    ? Math.floor((new Date(today).getTime() - new Date(lastBackup).getTime()) / 86400000)
    : null;
  const nudgeUntil = state.settings.backupNudgeDismissedUntil;
  const showBackupNudge = isOwner && (backupAgeDays === null || backupAgeDays > 14) && (!nudgeUntil || nudgeUntil < today);
  const dismissBackupNudge = async () => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    try {
      if (backend) {
        await backend.updateSettings({ backupNudgeDismissedUntil: todayStr(d) });
        await refresh();
      } else {
        const next = clone(state);
        next.settings.backupNudgeDismissedUntil = todayStr(d);
        setState(next);
      }
    } catch (err) {
      toast(plainError(err), 'error');
    }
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
      supplierPhone: last?.supplierPhone || '',
      items: [{ code: product.code, productId: product.id, label: productDisplayName(product), qty: String(suggestedReorderQty(product, threshold)), rate: last ? String(last.rate) : '' }],
    });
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
      ? 'No orders yet today — tap Order to make your first order.'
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
          { label: 'Order', icon: '🧾', primary: true, onTap: () => go('sale-new') },
          { label: 'Purchase', icon: '⇥', primary: false, onTap: () => go('purchase-new') },
          { label: 'Expense', icon: '✎', primary: false, onTap: () => go('expenses', undefined, { add: true }) },
          { label: 'Product', icon: '▦', primary: false, onTap: () => go('products', undefined, { add: true }) },
        ]
      : [
          { label: 'Order', icon: '🧾', primary: true, onTap: () => go('sale-new') },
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
        <button onClick={() => go('sale-new')}><span className="qa-ico">🧾</span>New Order</button>
        <button onClick={() => go('purchase-new')}><span className="qa-ico">⇥</span>New Purchase</button>
        <button onClick={() => go('expenses')}><span className="qa-ico">✎</span>Add Expense</button>
        <button onClick={() => go('products')}><span className="qa-ico">▦</span>Add Product</button>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Today's Sales</div>
          <div className="value"><CountUp value={salesToday} money /></div>
          <div className="note">{todaySales.length} order{todaySales.length === 1 ? '' : 's'} today{returnsToday > 0 ? ` · returns -${fmtMoney(returnsToday)}` : ''}</div>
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
              <div className="label">Orders Today</div>
              <div className="value"><CountUp value={todaySales.length} /></div>
              <div className="note">Orders made today</div>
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
            <h2>Recent Orders</h2>
            {recentSales.length === 0 && <p className="muted">No orders yet. Tap New Order to make your first order.</p>}
            {recentSales.map((x) => (
              <button key={x.id} className="list-row" onClick={() => go('sale', x.id)}>
                <span>
                  <span className="strong">{x.billNo}</span> · {x.customerName}
                  <br />
                  <span className="muted small">{fmtDate(x.date)}{x.status === 'void' ? ' · VOID' : ''}{x.editedAt ? ' · Edited' : ''}</span>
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
                  <span className="strong">{productDisplayName(prod)}</span>
                  <br />
                  <span className="muted small">
                    Stock {prod.stock} {prod.unit} · alert at {threshold} or below · order {suggestedReorderQty(prod, threshold)} {prod.unit}
                  </span>
                </button>
                <span className="low-actions">
                  <StockBadge p={prod} threshold={threshold} />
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
                  <span className="muted small">{fmtDate(x.date)} · Bill {x.billNo}{x.status === 'void' ? ' · VOID' : ''}{x.editedAt ? ' · Edited' : ''}</span>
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
    { name: 'sales', label: 'Orders', icon: '₹', sub: 'All orders' },
    { name: 'returns', label: 'Sales Returns', icon: '↩', sub: 'Items brought back' },
    { name: 'estimates', label: 'Estimates', icon: '✧', sub: 'Quotations, convert to order' },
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
  const { state, isOwner, setState, toast, backend, refresh } = ctx;
  // Categories are created only in Manage Categories (owner). This form
  // can only pick an existing one.
  const categories = allCategories(state);
  const [name, setName] = useState(product?.name || '');
  const [code, setCode] = useState(product?.code || '');
  // Category starts blank (dash) — nothing on this form is compulsory.
  const [category, setCategory] = useState(product?.category || '');
  // No Brand field on this form (client request). A brand already stored
  // on the product (e.g. from CSV import) is preserved untouched on edit.
  const existingBrand = product?.brand || '';
  const [unit, setUnit] = useState(product?.unit || 'pcs');
  const [sellingPrice, setSellingPrice] = useState(product && product.sellingPrice > 0 ? String(product.sellingPrice) : '');
  const [openingStock, setOpeningStock] = useState(product ? String(product.openingStock) : '');
  const [openingCost, setOpeningCost] = useState(product && product.openingCost > 0 ? String(product.openingCost) : '');
  const [error, setError] = useState('');
  const save = useSave();
  const requestId = useRef(newRequestId());
  const effectiveCategory = category;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Nothing is compulsory: staff may not know every detail, but the
    // stock must go in. Blank details show as a dash on the card and
    // can be filled later from Edit. Only wrong numbers are stopped.
    if (!isValidNumberText(sellingPrice) || num(sellingPrice) < 0) return setError('Selling price cannot be negative');
    if (code.trim() && state.products.some((x) => !x.archived && x.id !== product?.id && x.code.trim().toLowerCase() === code.trim().toLowerCase())) {
      return setError(`Product code ${code.trim()} is already used. Use a different code.`);
    }
    if (!product && (!isValidNumberText(openingStock) || num(openingStock) < 0)) return setError('Opening stock cannot be negative');
    // Opening price: entered by both roles on Add; on Edit only the
    // owner sees (and can correct) it. Blank means ₹0, as on Add.
    if ((!product || isOwner) && (!isValidNumberText(openingCost) || num(openingCost) < 0)) return setError('Opening stock price cannot be negative');
    setError('');
    try {
      await save.run(async () => {
        if (backend) {
          if (product) {
            await backend.updateProduct(product.id, {
              name: name.trim(),
              code: code.trim(),
              category: effectiveCategory,
              brand: existingBrand,
              unit,
              sellingPrice: num(sellingPrice),
              // Only a real change goes to the owner-only RPC, so a
              // plain name/price edit never touches average cost.
              ...(isOwner && num(openingCost) !== product.openingCost
                ? { openingCost: num(openingCost) }
                : {}),
            });
          } else {
            await backend.createProduct({
              name: name.trim(),
              code: code.trim(),
              category: effectiveCategory,
              brand: existingBrand,
              unit,
              sellingPrice: num(sellingPrice),
              openingStock: num(openingStock),
              openingCost: num(openingCost),
            }, requestId.current);
          }
          await refresh();
        } else if (product) {
          let next = updateProduct(state, product.id, {
            name: name.trim(),
            code: code.trim(),
            category: effectiveCategory,
            brand: existingBrand,
            unit,
            sellingPrice: num(sellingPrice),
          });
          if (isOwner && num(openingCost) !== product.openingCost) {
            next = editOpeningCost(next, product.id, num(openingCost));
          }
          setState(next);
        } else {
          setState(
            addProduct(state, {
              name: name.trim(),
              code: code.trim(),
              category: effectiveCategory,
              brand: existingBrand,
              unit,
              sellingPrice: num(sellingPrice),
              openingStock: num(openingStock),
              openingCost: num(openingCost),
            }),
          );
        }
      });
      toast(product ? 'Product updated' : `Product added · ${name.trim() || code.trim() || DASH}`);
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
          <Field label="Product name" span2 helper="Leave anything blank if not known — it shows as — and can be added later.">
            <input className="input input-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cement 50kg Bag" autoFocus />
          </Field>
          <Field label="Code / SKU">
            <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. 101" />
          </Field>
          <Field label="Category">
            <select
              className="input" value={category}
              onChange={(e) => setCategory(e.target.value)} aria-label="Category"
            >
              <option value="">{DASH}</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Unit">
            <select className="input" value={unit} onChange={(e) => setUnit(e.target.value)}>
              {[...new Set([unit, ...UNITS])].map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </Field>
          <Field label="Selling price" helper="Price per unit for customers">
            <MoneyInput value={sellingPrice} onChange={setSellingPrice} ariaLabel="Selling price" />
          </Field>
          {!product && (
            <>
              <div className="opening-row span2">
                <Field label="Opening stock qty">
                  <span className="input-wrap">
                    <input className="input has-suffix" type="number" min="0" step="any" inputMode="decimal" value={openingStock} onChange={(e) => setOpeningStock(e.target.value)} placeholder="0" aria-label="Opening stock qty" />
                    <span className="input-suffix">{unit}</span>
                  </span>
                </Field>
                <Field label="Opening stock price / pc">
                  <MoneyInput value={openingCost} onChange={setOpeningCost} ariaLabel="Opening stock price per piece" />
                </Field>
              </div>
              <p className="field-helper opening-hint span2">Stock already in shop, at what you paid per piece.</p>
            </>
          )}
          {product && isOwner && (
            <>
              <div className="opening-row span2">
                <Field label="Opening stock qty">
                  <span className="input-wrap">
                    <input className="input has-suffix" type="number" value={product.openingStock} readOnly aria-label="Opening stock qty" />
                    <span className="input-suffix">{unit}</span>
                  </span>
                </Field>
                <Field label="Opening stock price / pc">
                  <MoneyInput value={openingCost} onChange={setOpeningCost} ariaLabel="Opening stock price per piece" />
                </Field>
              </div>
              <p className="field-helper opening-hint span2">Opening qty was entered when the product was added. Changing this updates average price and stock value. Past orders stay as they were.</p>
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
  const [showImport, setShowImport] = useState(false);
  const [showCategories, setShowCategories] = useState(false);
  const [showCount, setShowCount] = useState(100);
  const lastRates = useMemo(() => lastPurchaseRates(state), [state]);

  const categories = ['All', ...allCategories(state)];
  const products = state.products
    .filter((p) => !p.archived)
    .filter((p) => category === 'All' || p.category === category)
    .filter((p) => !lowOnly || isLowStock(p, lowStockThreshold(state)))
    .filter((p) => {
      const q = search.trim().toLowerCase();
      return !q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || p.brand.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      // Exact product code first when searching.
      const q = search.trim().toLowerCase();
      const rank = (x: Product) =>
        q && x.code.toLowerCase() === q ? 0
        : q && x.code.toLowerCase().startsWith(q) ? 1
        : 2;
      return rank(a) - rank(b) || a.name.localeCompare(b.name);
    });

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Products / Stock</h1>
          <div className="sub">{products.length} product{products.length === 1 ? '' : 's'} shown</div>
        </div>
        <div className="btn-row">
          {isOwner && (
            <button className="btn secondary" onClick={() => setShowCategories(true)}>Manage Categories</button>
          )}
          {isOwner && (
            <button className="btn secondary" onClick={() => setShowImport(true)}>Import Products (CSV)</button>
          )}
          <button className="btn" onClick={() => setShowForm(true)}>+ Add Product</button>
        </div>
      </div>

      <div className="toolbar">
        <input
          className="input grow" placeholder="Search product, code or brand…"
          value={search} onChange={(e) => { setSearch(e.target.value); setShowCount(100); }}
        />
        <select className="input" value={category} onChange={(e) => { setCategory(e.target.value); setShowCount(100); }} aria-label="Category">
          {categories.map((c) => <option key={c} value={c}>{c === 'All' ? 'All categories' : c}</option>)}
        </select>
        <button className={`chip${lowOnly ? ' active' : ''}`} onClick={() => { setLowOnly(!lowOnly); setShowCount(100); }}>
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
        {products.slice(0, showCount).map((p) => {
          const lastRate = lastRates.get(p.id) ?? null;
          return (
            <button key={p.id} className="product-card" onClick={() => go('product', p.id)}>
              <div className="p-name">{productDisplayName(p)}</div>
              <div className="p-meta">{[p.brand, p.category].filter(Boolean).join(' · ') || DASH}</div>
              <div className="p-rows">
                <span className="k">Code</span>
                <span className="v">{p.code ? p.code : DASH}</span>
                <span className="k">Stock</span>
                <span className="v">{p.stock} {p.unit}</span>
                <span className="k">Selling price</span>
                <span className="v">{p.sellingPrice > 0 ? fmtMoney(p.sellingPrice) : DASH}</span>
                {isOwner && (
                  <>
                    <span className="k">Avg purchase price</span>
                    <span className="v">{p.avgCost > 0 ? fmtMoney(p.avgCost) : DASH}</span>
                    <span className="k">Last purchase price</span>
                    <span className="v">{lastRate !== null ? fmtMoney(lastRate) : DASH}</span>
                    <span className="k">Stock value</span>
                    <span className="v">{p.avgCost > 0 ? fmtMoney(round2(p.stock * p.avgCost)) : DASH}</span>
                  </>
                )}
              </div>
              <div style={{ marginTop: 10 }}><StockBadge p={p} threshold={lowStockThreshold(state)} /></div>
            </button>
          );
        })}
      </div>
      {products.length > showCount && (
        <button className="btn secondary" style={{ marginTop: 12 }} onClick={() => setShowCount((c) => c + 200)}>
          Show more products ({showCount} of {products.length} shown)
        </button>
      )}
      {showForm && <ProductFormModal ctx={ctx} onClose={() => setShowForm(false)} />}
      {showImport && <ImportProductsModal ctx={ctx} onClose={() => setShowImport(false)} />}
      {showCategories && <ManageCategoriesModal ctx={ctx} onClose={() => setShowCategories(false)} />}
    </div>
  );
}

function ManageCategoriesModal({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { state, isOwner, setState, toast, confirm, backend, refresh } = ctx;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newCategory, setNewCategory] = useState('');
  const [error, setError] = useState('');
  // Category being deleted while products still use it: owner picks where
  // those products move, then delete happens in one step.
  const [deleting, setDeleting] = useState<string | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const save = useSave();
  const categories = allCategories(state);
  const usedCount = (name: string) =>
    state.products.filter((x) => x.category.toLowerCase() === name.toLowerCase()).length;

  const doAdd = async () => {
    const clean = newCategory.trim();
    const problem = categoryNameError(state, clean);
    if (problem) return setError(problem);
    setError('');
    try {
      await save.run(async () => {
        if (backend) { await backend.createCategory(clean); await refresh(); }
        else setState(addCategory(state, clean));
      });
      setNewCategory('');
      toast(`Category added · ${clean}`);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(plainError(err));
    }
  };

  const doRename = async (oldName: string) => {
    const newName = (drafts[oldName] ?? oldName).trim();
    if (!newName) return setError('Category name cannot be empty');
    if (newName === oldName) return setError('That is already the category name — type a different name to rename');
    setError('');
    try {
      await save.run(async () => {
        if (backend) { await backend.renameCategory(oldName, newName); await refresh(); }
        else setState(renameCategory(state, oldName, newName));
      });
      toast(`Category renamed to ${newName}`);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  const runDelete = async (name: string, target?: string) => {
    setError('');
    try {
      await save.run(async () => {
        if (backend) { await backend.deleteCategory(name, target); await refresh(); }
        else setState(deleteCategory(state, name, target));
      });
      setDeleting(null);
      toast(target
        ? `Category “${name}” deleted — products moved to ${target}`
        : `Category “${name}” deleted`);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  const doDelete = async (name: string) => {
    if (categories.length <= 1) {
      return setError('Keep at least one category — products need a category.');
    }
    const used = usedCount(name);
    if (used > 0) {
      // Never orphan products: ask where they move first.
      const others = categories.filter((c) => c.toLowerCase() !== name.toLowerCase());
      setMoveTo(others[0] || '');
      setDeleting(name);
      setError('');
      return;
    }
    const ok = await confirm({
      title: `Delete category “${name}”?`,
      message: 'No products use this category, so nothing else changes.',
      confirmLabel: 'Delete Category',
      danger: true,
    });
    if (ok) await runDelete(name);
  };

  if (!isOwner) {
    return (
      <Modal title="Manage Categories" onClose={onClose}>
        <p className="muted">Only the shop owner can add, rename or delete categories.</p>
        <div className="btn-row"><button className="btn secondary" onClick={onClose}>Close</button></div>
      </Modal>
    );
  }

  return (
    <Modal title="Manage Categories" onClose={onClose}>
      {error && <div className="error-box">{error}</div>}
      <p className="muted small" style={{ marginTop: 0 }}>
        Add a category here, then pick it while adding a product. Rename
        updates every product in that category. Deleting a category
        that products use first asks where to move those products.
      </p>
      <form
        className="add-category-row"
        onSubmit={(e) => { e.preventDefault(); void doAdd(); }}
      >
        <span className="grow">
          <label className="add-category-label" htmlFor="new-category-name">Add category</label>
          <input
            id="new-category-name" className="input" value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            placeholder="New category name" aria-label="New category name"
            data-enter-submit
          />
        </span>
        <SaveButton phase={save.phase} label="Add Category" savingLabel="Adding…" savedLabel="Added" />
      </form>
      {categories.map((name) => {
        const used = usedCount(name);
        return (
          <form key={name} className="category-row" onSubmit={(e) => { e.preventDefault(); void doRename(name); }}>
            <span className="grow">
              <input
                className="input" value={drafts[name] ?? name}
                onChange={(e) => setDrafts({ ...drafts, [name]: e.target.value })}
                aria-label={`Category ${name}`}
              />
              <span className="muted small">
                {used === 0 ? 'No products' : `${used} product${used === 1 ? '' : 's'}`}
              </span>
            </span>
            <button className="btn secondary small" type="submit" disabled={save.busy}>Rename</button>
            <button
              className="btn danger small" type="button" disabled={save.busy}
              onClick={() => void doDelete(name)} aria-label={`Delete category ${name}`}
            >
              Delete
            </button>
          </form>
        );
      })}
      <div className="btn-row" style={{ marginTop: 14 }}>
        <button className="btn secondary" onClick={onClose}>Close</button>
      </div>

      {deleting && (
        <Modal title={`Delete category “${deleting}”?`} onClose={() => setDeleting(null)}>
          <p style={{ marginTop: 0 }}>
            <strong>{usedCount(deleting)} product{usedCount(deleting) === 1 ? '' : 's'}</strong>{' '}
            use this category. Move {usedCount(deleting) === 1 ? 'it' : 'them'} to another
            category, then “{deleting}” is deleted.
          </p>
          <Field label="Move products to">
            <select
              className="input" value={moveTo} aria-label="Move products to category"
              onChange={(e) => setMoveTo(e.target.value)}
            >
              {categories
                .filter((c) => c.toLowerCase() !== deleting.toLowerCase())
                .map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <div className="btn-row">
            <SaveButton
              phase={save.phase} label="Move & Delete" type="button"
              onClick={() => void runDelete(deleting, moveTo)}
            />
            <button className="btn secondary" type="button" onClick={() => setDeleting(null)} disabled={save.busy}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}

function PaymentEditModal({
  ctx, payment, onClose,
}: {
  ctx: Ctx;
  payment: State['payments'][number];
  onClose: () => void;
}) {
  const { state, setState, toast, backend, refresh } = ctx;
  const [amount, setAmount] = useState(String(payment.amount));
  const [date, setDate] = useState(payment.date);
  const [mode, setMode] = useState(payment.mode);
  const [error, setError] = useState('');
  const save = useSave();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(num(amount) > 0)) return setError('Enter an amount more than ₹0');
    setError('');
    try {
      await save.run(async () => {
        if (backend) {
          await backend.updatePayment(payment.id, { amount: num(amount), date, mode });
          await refresh();
        } else {
          setState(updatePayment(state, payment.id, { amount: num(amount), date, mode }));
        }
      });
      toast('Payment updated — due recalculated');
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };
  return (
    <Modal title="Edit Payment" onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <Field label="Amount">
          <MoneyInput value={amount} onChange={setAmount} autoFocus ariaLabel="Payment amount" />
        </Field>
        <div className="form-grid">
          <Field label="Payment mode">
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

function ImportProductsModal({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { state, setState, toast, backend, refresh } = ctx;
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [mode, setMode] = useState<'skip' | 'update'>('skip');
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const save = useSave();

  const existingCodes = new Set(
    state.products.map((x) => x.code.trim().toLowerCase()).filter(Boolean),
  );
  const duplicateCount = rows.filter(
    (r) => !r.error && r.code && existingCodes.has(r.code.trim().toLowerCase()),
  ).length;
  const errorCount = rows.filter((r) => r.error).length;

  const onFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseProductCsv(String(reader.result));
      setRows(parsed);
      setFileName(file.name);
      setSummary(null);
      setError(parsed.length === 0 ? 'No product rows found in this file. Check the template format.' : '');
    };
    reader.onerror = () => setError('Could not read this file.');
    reader.readAsText(file);
  };

  const doImport = async () => {
    setError('');
    try {
      const result = await save.run(async () => {
        if (backend) {
          const sum = await backend.importProducts(rows, mode);
          await refresh();
          return sum;
        }
        const r = importProducts(state, rows, mode);
        setState(r.state);
        return r.summary;
      });
      setSummary(result);
      toast(`Import done · ${result.added} added, ${result.updated} updated, ${result.skipped} skipped`);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(plainError(err));
    }
  };

  return (
    <Modal title="Import Products (CSV)" onClose={onClose}>
      {error && <div className="error-box">{error}</div>}
      <p className="muted small" style={{ marginTop: 0 }}>
        Bring your full catalogue in one go. Columns: name, code, category,
        brand, unit, selling price, opening stock, opening cost.
      </p>
      <div className="btn-row" style={{ marginBottom: 12 }}>
        <button
          className="btn secondary small" type="button"
          onClick={() => download('rtc-hardware-product-template.csv', IMPORT_TEMPLATE)}
        >
          Download Template
        </button>
        <button className="btn secondary small" type="button" onClick={() => fileRef.current?.click()}>
          Choose CSV File
        </button>
        <input
          ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }}
        />
        {fileName && <span className="muted small">{fileName} · {rows.length} rows</span>}
      </div>

      {rows.length > 0 && !summary && (
        <>
          <Field label="If product code already exists">
            <Segmented
              options={['Skip existing', 'Update existing']}
              value={mode === 'skip' ? 'Skip existing' : 'Update existing'}
              onChange={(v) => setMode(v === 'Skip existing' ? 'skip' : 'update')}
              ariaLabel="Duplicate code handling"
            />
          </Field>
          <p className="muted small">
            {duplicateCount} duplicate code{duplicateCount === 1 ? '' : 's'} will be{' '}
            {mode === 'skip' ? 'skipped' : 'updated (details overwritten, stock set to opening stock)'}.
            {errorCount > 0 ? ` ${errorCount} row${errorCount === 1 ? '' : 's'} have errors and will not import.` : ''}
          </p>
          <div className="table-wrap import-preview">
            <table>
              <thead>
                <tr><th>Row</th><th>Code</th><th>Name</th><th>Category</th><th className="num">Price</th><th className="num">Stock</th><th>Status</th></tr>
              </thead>
              <tbody>
                {rows.slice(0, 50).map((r) => (
                  <tr key={r.rowNumber} className={r.error ? 'row-error' : ''}>
                    <td>{r.rowNumber}</td>
                    <td>{r.code || '-'}</td>
                    <td>{r.name || '-'}</td>
                    <td>{r.category}</td>
                    <td className="num">{Number.isFinite(r.sellingPrice) ? fmtMoney(r.sellingPrice) : '-'}</td>
                    <td className="num">{Number.isFinite(r.openingStock) ? r.openingStock : '-'}</td>
                    <td>{r.error
                      ? <span className="neg">{r.error}</span>
                      : r.code && existingCodes.has(r.code.trim().toLowerCase())
                        ? <span className="badge amber">duplicate code</span>
                        : <span className="badge green">new</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 50 && <p className="muted small">Showing first 50 of {rows.length} rows. All rows will import.</p>}
        </>
      )}

      {summary && (
        <div className="info-box">
          <strong>Import complete:</strong> {summary.added} added · {summary.updated} updated ·{' '}
          {summary.skipped} skipped · {summary.errors.length} errors
          {summary.errors.length > 0 && (
            <ul className="import-errors">
              {summary.errors.slice(0, 20).map((e, i) => (
                <li key={i}>Row {e.rowNumber}{e.name ? ` (${e.name})` : ''}: {e.error}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="btn-row">
        {summary ? (
          <button className="btn" onClick={onClose}>Done</button>
        ) : (
          <>
            <SaveButton
              phase={save.phase}
              label={rows.length ? `Import ${rows.length} Products` : 'Choose a file first'}
              type="button" onClick={doImport}
              disabled={!rows.length || rows.every((r) => !!r.error)}
            />
            <button className="btn secondary" type="button" onClick={onClose} disabled={save.busy}>Cancel</button>
          </>
        )}
      </div>
      {!summary && rows.length === 0 && (
        <p className="muted small">Choose a CSV file to preview it here before importing.</p>
      )}
    </Modal>
  );
}

function ProductDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, confirm, backend, refresh } = ctx;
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

  const purchaseHistory = state.purchases.filter((x) => x.status !== 'deleted')
    .filter((p) => p.items.some((i) => i.productId === product.id))
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((p) =>
      p.items
        .filter((i) => i.productId === product.id)
        .map((i) => ({ purchase: p, item: i })),
    );
  const salesHistory = state.sales.filter((x) => x.status !== 'deleted')
    .filter((s) => s.items.some((i) => i.productId === product.id))
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((s) => s.items.filter((i) => i.productId === product.id).map((i) => ({ sale: s, item: i })));
  const movements = state.movements
    .filter((m) => m.productId === product.id)
    .slice()
    .reverse();
  const totalPurchasedQty = purchaseHistory.filter((r) => r.purchase.status === 'active').reduce((a, r) => a + r.item.qty, 0);
  const totalPurchasedValue = purchaseHistory.filter((r) => r.purchase.status === 'active').reduce((a, r) => a + r.item.amount, 0);
  const returnHistory = activeSalesReturns(state)
    .filter((r) => r.items.some((i) => i.productId === product.id))
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((r) => r.items.filter((i) => i.productId === product.id)
      .map((i) => ({ salesReturn: r, item: i })));
  const totalReturnedQty = round2(returnHistory.reduce((a, r) => a + r.item.qty, 0));
  const totalSoldQty = round2(
    salesHistory.filter((r) => r.sale.status === 'active').reduce((a, r) => a + r.item.qty, 0)
    - totalReturnedQty,
  );
  const lastRate = lastPurchaseRate(state, product.id);

  const doAdjust = async (sign: 1 | -1) => {
    setError('');
    const qty = num(adjustQty);
    if (!(qty > 0)) return setError('Enter adjustment qty more than 0');
    try {
      await save.run(async () => {
        const reason = adjustReason.trim() || (sign > 0 ? 'Stock added manually' : 'Stock removed manually');
        if (backend) {
          await backend.adjustStock(product.id, sign * qty, reason);
          await refresh();
        } else {
          setState(adjustStock(state, product.id, sign * qty, reason));
        }
      });
      setAdjustQty('');
      setAdjustReason('');
      toast(sign > 0 ? `Stock added · ${productDisplayName(product)}` : `Stock removed · ${productDisplayName(product)}`);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  const doArchive = async () => {
    const ok = await confirm({
      title: `Remove "${productDisplayName(product)}"?`,
      message: 'It will disappear from the product list and new orders. Its purchase and order history stays saved in old orders.',
      confirmLabel: 'Remove Product',
      danger: true,
    });
    if (!ok) return;
    try {
      await save.run(async () => {
        if (backend) {
          await backend.archiveProduct(product.id);
          await refresh();
        } else {
          setState(archiveProduct(state, product.id));
        }
      });
      toast('Product removed from list');
      go('products');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') toast(plainError(err), 'error');
    }
  };

  const purchaseThis = () => {
    const last = lastSupplierForProduct(state, product.id);
    go('purchase-new', undefined, {
      supplierName: last?.supplierName || '',
      supplierPhone: last?.supplierPhone || '',
      items: [{
        code: product.code,
        productId: product.id,
        label: productDisplayName(product),
        qty: String(suggestedReorderQty(product, lowStockThreshold(state))),
        rate: last ? String(last.rate) : '',
      }],
    });
  };

  return (
    <div>
      <button className="back-link" onClick={() => go('products')}>← Products / Stock</button>
      <div className="page-head">
        <div>
          <h1>{productDisplayName(product)}</h1>
          <div className="sub">
            <span className={`badge ${product.code ? 'green' : 'amber'}`}>{product.code ? `Code ${product.code}` : `Code ${DASH}`}</span>
            {' '}{[product.brand, product.category].filter(Boolean).join(' · ') || DASH}
          </div>
        </div>
        <div className="btn-row">
          {isLowStock(product, lowStockThreshold(state)) && (
            <button className="btn" onClick={purchaseThis}>Purchase {suggestedReorderQty(product, lowStockThreshold(state))} {product.unit}</button>
          )}
          <button className="btn secondary" onClick={() => setShowEdit(true)}>Edit</button>
          {isOwner && <button className="btn danger" onClick={doArchive}>Remove Product</button>}
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="label">Current Stock</div>
          <div className="value">{product.stock} {product.unit}</div>
          <div className="note"><StockBadge p={product} threshold={lowStockThreshold(state)} /></div>
        </div>
        <div className="stat">
          <div className="label">Selling Price</div>
          <div className="value">{product.sellingPrice > 0 ? fmtMoney(product.sellingPrice) : DASH}</div>
          <div className="note">Per {product.unit}</div>
        </div>
        {isOwner && (
          <>
            <div className="stat">
              <div className="label">Avg Purchase Price</div>
              <div className="value">{product.avgCost > 0 ? fmtMoney(product.avgCost) : DASH}</div>
              <div className="note">Last bought at {lastRate !== null ? fmtMoney(lastRate) : DASH}</div>
            </div>
            <div className="stat">
              <div className="label">Stock Value</div>
              <div className="value">{product.avgCost > 0 ? fmtMoney(round2(product.stock * product.avgCost)) : DASH}</div>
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
            <span>{totalSoldQty} {product.unit}{totalReturnedQty > 0 ? ` (after ${totalReturnedQty} ${product.unit} returned)` : ''}</span>
            <span className="k">Opening stock</span>
            <span>{product.openingStock > 0 || product.openingCost > 0
              ? `${product.openingStock} ${product.unit} at ${product.openingCost > 0 ? fmtMoney(product.openingCost) : DASH}`
              : DASH}</span>
            <span className="k">Low stock alert</span>
            <span>At {lowStockThreshold(state)} {product.unit} or below (shop-wide, set in Settings)</span>
          </div>
        </div>
      )}

      {isOwner && (
        <div className="card" data-enter-scope>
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
                {purchaseHistory.slice(0, 100).map((r, i) => (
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
        <h2>Order History</h2>
        {salesHistory.length === 0 && returnHistory.length === 0 && <p className="muted">No sales recorded for this product yet.</p>}
        {(salesHistory.length > 0 || returnHistory.length > 0) && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Date</th><th>Order No</th><th>Customer</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr>
              </thead>
              <tbody>
                {salesHistory.slice(0, 100).map((r, i) => (
                  <tr key={i} className="clickable" onClick={() => go('sale', r.sale.id)}>
                    <td>{fmtDate(r.sale.date)}{r.sale.status === 'void' && <span className="badge red" style={{ marginLeft: 6 }}>VOID</span>}</td>
                    <td>{r.sale.billNo}</td>
                    <td>{r.sale.customerName}</td>
                    <td className="num">{r.item.qty} {product.unit}</td>
                    <td className="num">{fmtMoney(r.item.rate)}</td>
                    <td className="num">{fmtMoney(r.item.amount)}</td>
                  </tr>
                ))}
                {returnHistory.slice(0, 100).map((r, i) => (
                  <tr key={`ret-${i}`} className="clickable" onClick={() => go('return', r.salesReturn.id)}>
                    <td>{fmtDate(r.salesReturn.date)}<span className="badge amber" style={{ marginLeft: 6 }}>RETURN</span></td>
                    <td>{r.salesReturn.returnNo}</td>
                    <td>{r.salesReturn.customerName}</td>
                    <td className="num">-{r.item.qty} {product.unit}</td>
                    <td className="num">{fmtMoney(r.item.rate)}</td>
                    <td className="num">-{fmtMoney(r.item.netAmount)}</td>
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
                {movements.slice(0, 100).map((m) => (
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
  /** Purchase rows: the plain product code typed/known by heart. */
  code?: string;
  /** Set once a product is picked (by code or from the search list). */
  productId?: string;
  label: string;
  qty: string;
  rate: string;
}

const productLabel = (p: Product) => (p.code ? `${productDisplayName(p)} (${p.code})` : productDisplayName(p));

function resolveProduct(state: State, label: string): Product | undefined {
  const q = label.trim().toLowerCase();
  if (!q) return undefined;
  const active = state.products.filter((p) => !p.archived);
  const byLabel = active.find((p) => productLabel(p).toLowerCase() === q);
  if (byLabel) return byLabel;
  const byCode = active.filter((p) => p.code.trim().toLowerCase() === q);
  if (byCode.length === 1) return byCode[0];
  const byName = active.filter((p) => p.name.trim().toLowerCase() === q);
  return byName.length === 1 ? byName[0] : undefined;
}

/** The product a bill row currently points at, however it was picked. */
function resolveRowProduct(state: State, row: ItemRow): Product | undefined {
  if (row.productId) {
    const byId = state.products.find((p) => p.id === row.productId && !p.archived);
    if (byId) return byId;
  }
  if (row.code?.trim()) {
    const byCode = productByExactCode(state.products, row.code);
    if (byCode) return byCode;
  }
  return resolveProduct(state, row.label);
}

/**
 * Purchase rows always carry code + productId + plain name, so edit /
 * repeat / reorder / old drafts open with the Code box and the filled
 * product name side by side.
 */
function normalizePurchaseRows(state: State, rows: ItemRow[]): ItemRow[] {
  return rows.map((row) => {
    const product = resolveRowProduct(state, row);
    if (!product) return { code: row.code || '', label: row.label, qty: row.qty, rate: row.rate };
    return {
      code: product.code,
      productId: product.id,
      label: productDisplayName(product),
      qty: row.qty,
      rate: row.rate,
    };
  });
}

export interface BillPrefill {
  supplierName?: string;
  supplierPhone?: string;
  customerName?: string;
  customerPhone?: string;
  items?: ItemRow[];
  discount?: string;
  /** Order form mode: order (default), estimate, edit order, edit estimate, convert. */
  docType?: 'order' | 'estimate';
  editSaleId?: string;
  editEstimateId?: string;
  convertEstimateId?: string;
  editPurchaseId?: string;
  validityDays?: string;
  date?: string;
  paid?: string;
  paymentMode?: string;
  billNo?: string;
}

function ProductPicker({
  ctx, mode, value, onPick, onType, autoFocus, inputId, onEnterEmpty, onAdvance, placeholder,
}: {
  ctx: Ctx;
  mode: 'purchase' | 'sale';
  value: string;
  onPick: (p: Product) => void;
  onType: (label: string) => void;
  autoFocus?: boolean;
  inputId: string;
  onEnterEmpty?: () => void;
  onAdvance?: () => void;
  placeholder?: string;
}) {
  const { state, isOwner } = ctx;
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const q = value.trim().toLowerCase();
  // Exact product code first — the counter knows codes by heart.
  const matches = searchProducts(state.products, value, 8);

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
        onFocus={() => { if (value.trim()) setOpen(true); }}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { onType(e.target.value); setOpen(true); setHighlight(0); }}
        data-enter-custom
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHighlight((h) => Math.min(h + 1, matches.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') {
            e.preventDefault();
            if (e.ctrlKey || e.metaKey) {
              const scope = e.currentTarget.closest('form, [data-enter-scope]');
              if (scope) submitEnterScope(scope);
            } else if (e.shiftKey) enterNavStep(e.currentTarget, -1);
            else if (!value.trim() && onEnterEmpty) onEnterEmpty();
            else if (matches[highlight]) pick(matches[highlight]);
            else if (onAdvance) onAdvance();
          }
          else if (e.key === 'Escape') setOpen(false);
        }}
        placeholder={placeholder || 'Type product code or name…'}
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
                <span className="strong">{productDisplayName(prod)}</span>
                <span className="muted small">
                  {prod.code ? `Code ${prod.code} · ` : `Code ${DASH} · `}Stock {prod.stock} {prod.unit}
                  {mode === 'sale' && prod.stock <= 0 ? ' · Out of stock' : ''}
                </span>
              </span>
              <span className="picker-price">
                {mode === 'sale'
                  ? (prod.sellingPrice > 0 ? fmtMoney(prod.sellingPrice) : DASH)
                  : (() => {
                      const last = lastPurchaseRate(state, prod.id);
                      if (last !== null) return <span className="muted small">last {fmtMoney(last)}</span>;
                      return isOwner && prod.avgCost > 0
                        ? <span className="muted small">avg {fmtMoney(prod.avgCost)}</span>
                        : '';
                    })()}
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
  estimateMode = false,
  originalQtyByProduct,
}: {
  ctx: Ctx;
  mode: 'purchase' | 'sale';
  rows: ItemRow[];
  setRows: (r: ItemRow[]) => void;
  autoFocusFirst?: boolean;
  estimateMode?: boolean;
  originalQtyByProduct?: Record<string, number>;
}) {
  const { state } = ctx;
  const isPurchase = mode === 'purchase';

  const defaultRateFor = (product: Product): string => {
    if (mode === 'sale') return product.sellingPrice > 0 ? String(product.sellingPrice) : '';
    // Last purchase rate for owner and employee alike (purchase rates are
    // visible to both); blank when never purchased — never invented.
    return purchaseRatePrefill(state, product.id);
  };

  const focusQty = (i: number) => {
    window.setTimeout(() => {
      const el = document.getElementById(`item-qty-${mode}-${i}`);
      if (el) focusEnterField(el);
    }, 40);
  };

  const pickProduct = (i: number, product: Product) => {
    setRows(rows.map((r, idx) => (idx === i
      ? {
          code: product.code,
          productId: product.id,
          label: isPurchase ? productDisplayName(product) : productLabel(product),
          qty: r.qty || '1',
          rate: defaultRateFor(product),
        }
      : r)));
    focusQty(i);
  };

  // Purchase Code box: exact code fills the product name + last rate at
  // once. Anything else clears the stale pick and keeps the typed code,
  // so the row can say plainly that no product has that code.
  const onCodeType = (i: number, code: string) => {
    const product = productByExactCode(state.products, code);
    setRows(rows.map((r, idx) => {
      if (idx !== i) return r;
      if (product) {
        return {
          code,
          productId: product.id,
          label: productDisplayName(product),
          qty: r.qty || '1',
          rate: defaultRateFor(product),
        };
      }
      return { code, productId: undefined, label: '', qty: r.qty, rate: '' };
    }));
  };

  const focusProductSearch = (i: number) => {
    window.setTimeout(() => {
      const el = document.getElementById(`item-product-${mode}-${i}`);
      if (el) focusEnterField(el);
    }, 40);
  };

  const focusDiscount = () => {
    const el = document.querySelector<HTMLElement>('[data-field="discount"]');
    if (el) focusEnterField(el);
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
    setRows([...rows, { code: '', label: '', qty: '', rate: '' }]);
    if (focus) {
      // Purchase entry starts at the next row's Code box; orders at the
      // product code/name box, as before.
      const nextId = isPurchase ? `item-code-${mode}-${rows.length}` : `item-product-${mode}-${rows.length}`;
      window.setTimeout(() => document.getElementById(nextId)?.focus(), 60);
    }
  };

  return (
    <div>
      <div className="item-rows">
        {rows.map((row, i) => {
          const product = resolveRowProduct(state, row);
          const amount = round2(num(row.qty) * num(row.rate));
          const aggregateQty = product
            ? rows.reduce((sum, r) => sum + (resolveRowProduct(state, r)?.id === product.id ? num(r.qty) : 0), 0)
            : 0;
          const duplicateRow = product
            ? rows.findIndex((r, idx) => idx !== i && resolveRowProduct(state, r)?.id === product.id)
            : -1;
          const unknownCode = isPurchase && !!row.code?.trim() && !product;
          const availableStock = product
            ? product.stock + (originalQtyByProduct?.[product.id] || 0)
            : 0;
          const overStock = mode === 'sale' && !estimateMode && product && aggregateQty > availableStock;
          const estimateOverStock = mode === 'sale' && estimateMode && product && aggregateQty > availableStock;
          return (
            <div className={`item-row${isPurchase ? ' purchase-row' : ''}`} key={i}>
              {isPurchase && (
                <div className="field item-code">
                  <label>Code</label>
                  <input
                    id={`item-code-${mode}-${i}`}
                    className="input input-lg" type="text" inputMode="numeric" autoComplete="off"
                    value={row.code || ''}
                    onChange={(e) => onCodeType(i, e.target.value)}
                    placeholder="e.g. 101"
                    aria-label={`Product code ${i + 1}`}
                    data-enter-custom
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      e.preventDefault();
                      if (e.ctrlKey || e.metaKey) {
                        const scope = e.currentTarget.closest('form, [data-enter-scope]');
                        if (scope) submitEnterScope(scope);
                      } else if (e.shiftKey) enterNavStep(e.currentTarget, -1);
                      else if (!row.code?.trim() && !row.label.trim()) focusDiscount();
                      else if (product) focusQty(i);
                      else focusProductSearch(i);
                    }}
                  />
                  <span className="item-helper">
                    {unknownCode && (
                      <span className="field-error">No product with code {row.code!.trim()}. Search by name →</span>
                    )}
                  </span>
                </div>
              )}
              <div className="field item-product">
                <label>Product {i + 1}</label>
                <ProductPicker
                  ctx={ctx} mode={mode} value={row.label}
                  inputId={`item-product-${mode}-${i}`}
                  autoFocus={autoFocusFirst && i === 0 && !isPurchase}
                  onPick={(prod) => pickProduct(i, prod)}
                  onType={(label) => update(i, isPurchase ? { label, code: '', productId: undefined } : { label, productId: undefined })}
                  onEnterEmpty={focusDiscount}
                  onAdvance={() => focusQty(i)}
                  placeholder={isPurchase ? 'Search product name…' : undefined}
                />
                <span className="item-helper">
                  {product && !overStock && !estimateOverStock && (
                    <span className="field-helper">
                      Stock available: {availableStock} {product.unit}
                      {mode === 'sale' && availableStock <= 0 ? ' — out of stock!' : ''}
                      {row.rate.trim() !== '' && num(row.rate) === 0 ? ' · Rate is ₹0 — check this is intentional.' : ''}
                    </span>
                  )}
                  {estimateOverStock && (
                    <span className="field-helper">Estimate qty is more than current stock ({availableStock} {product!.unit}) — stock is not deducted for estimates.</span>
                  )}
                  {overStock && (
                    <span className="field-error">Only {availableStock} {product!.unit} available in total — reduce qty.</span>
                  )}
                  {product && duplicateRow >= 0 && !overStock && !estimateOverStock && (
                    <span className="field-helper">Same product is already in row {duplicateRow + 1}.</span>
                  )}
                  {row.label && !product && <span className="field-error">Pick a product from the list above.</span>}
                </span>
              </div>
              <div className="field item-qty">
                <label>Qty{product ? ` (${product.unit})` : ''}</label>
                <span className="qty-stepper">
                  <button type="button" aria-label="Decrease qty" onClick={() => stepQty(i, -1)}>−</button>
                  <input
                    id={`item-qty-${mode}-${i}`}
                    className="input" type="number" min="0" step="any" inputMode="decimal"
                    value={row.qty} onChange={(e) => update(i, { qty: e.target.value })} placeholder="0"
                    aria-label="Quantity"
                  />
                  <button type="button" aria-label="Increase qty" onClick={() => stepQty(i, 1)}>+</button>
                </span>
              </div>
              <div className="field item-rate">
                <label>Rate</label>
                <MoneyInput
                  value={row.rate} onChange={(v) => update(i, { rate: v })} ariaLabel="Rate"
                  inputId={`item-rate-${mode}-${i}`}
                  enterCustom={i === rows.length - 1}
                  onKeyDown={i === rows.length - 1 ? (e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    if (e.ctrlKey || e.metaKey) {
                      const scope = e.currentTarget.closest('form, [data-enter-scope]');
                      if (scope) submitEnterScope(scope);
                    } else if (e.shiftKey) enterNavStep(e.currentTarget, -1);
                    else if (row.label.trim() || row.code?.trim()) addRow();
                    else focusDiscount();
                  } : undefined}
                />
              </div>
              <div className="item-amount">
                <span className="item-amount-label">Amount</span>
                <span className="item-amount-value">{fmtMoney(amount)}</span>
              </div>
              <button
                type="button" className="remove-btn" aria-label="Remove item"
                onClick={() => setRows(rows.length > 1 ? rows.filter((_, idx) => idx !== i) : [{ code: '', label: '', qty: '', rate: '' }])}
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
      <span className="muted small" style={{ marginLeft: 10 }}>
        {isPurchase
          ? 'Type the product code — name and last rate fill automatically. Enter: Code → Qty → Rate → next code; Enter on an empty code goes to Discount.'
          : 'Enter moves to the next field. Rate + Enter adds the next item; Enter on an empty item goes to Discount.'}
      </span>
    </div>
  );
}

function rowsToItems(ctx: Ctx, rows: ItemRow[]): { productId: string; qty: number; rate: number }[] {
  const filled = rows.filter((r) => r.code?.trim() || r.label.trim() || r.qty || r.rate);
  if (filled.length === 0) throw new Error('Add at least one item');
  return filled.map((r) => {
    const product = resolveRowProduct(ctx.state, r);
    if (!product) {
      throw new Error(r.code?.trim() && !r.label.trim()
        ? `No product with code ${r.code.trim()}. Search by name or remove that row.`
        : `Select a product from the list (you typed "${r.label}")`);
    }
    if (!isValidNumberText(r.qty) || !(num(r.qty) > 0)) throw new Error(`Enter qty more than 0 for ${productDisplayName(product)}`);
    if (!isValidNumberText(r.rate) || num(r.rate) < 0) throw new Error(`Enter a valid rate for ${productDisplayName(product)}`);
    return { productId: product.id, qty: num(r.qty), rate: num(r.rate) };
  });
}

function TotalsBox({
  subtotal,
  discount,
  setDiscount,
  paid,
  setPaid,
  hidePaid = false,
  totalLabel = 'Total',
}: {
  subtotal: number;
  discount: string;
  setDiscount: (v: string) => void;
  paid: string;
  setPaid: (v: string) => void;
  hidePaid?: boolean;
  totalLabel?: string;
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

  useEffect(() => {
    if (discMode === 'rs' && document.activeElement?.getAttribute('data-field') !== 'discount') {
      setDiscText(discount);
    }
  }, [discount, discMode]);

  const onDiscChange = (v: string) => {
    setDiscText(v);
    if (v === '') setDiscount('');
    else if (discMode === 'pct') setDiscount(String(discountAmount(subtotal, num(v), 'pct')));
    else setDiscount(String(num(v)));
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
          <MoneyInput value={discText} onChange={onDiscChange} ariaLabel="Discount in rupees" dataField="discount" />
        ) : (
          <span className="input-wrap totals-input">
            <input
              className="input has-suffix" type="number" min="0" max="100" step="any" inputMode="decimal"
              value={discText} onChange={(e) => onDiscChange(e.target.value)} placeholder="0" aria-label="Discount percent" data-field="discount"
            />
            <span className="input-suffix">%</span>
          </span>
        )}
      </div>
      {discMode === 'pct' && num(discount) > 0 && (
        <div className="t-row muted small"><span>Discount amount</span><span>-{fmtMoney(num(discount))}</span></div>
      )}
      {num(discount) > subtotal && (
        <div className="field-error">Discount is more than the subtotal — reduce the discount.</div>
      )}
      <div className="t-row grand"><span>{totalLabel}</span><span>{fmtMoney(total)}</span></div>
      {!hidePaid && (
      <>
      <div className="t-row">
        <span>Paid now</span>
        <MoneyInput value={paid} onChange={setPaid} ariaLabel="Paid now" dataField="paid" />
      </div>
      <div className="paid-quick">
        <button type="button" className="mini-chip" onClick={() => setPaid(String(total))}>Full</button>
        <button type="button" className="mini-chip" onClick={() => setPaid(String(round2(total / 2)))}>Half</button>
        <button type="button" className="mini-chip" onClick={() => setPaid('')}>Clear</button>
      </div>
      {num(paid) > total && (
        <div className="field-error">Paid is more than the total — return {fmtMoney(round2(num(paid) - total))} as change and enter only the bill total.</div>
      )}
      <div className="t-row">
        <span>Due</span>
        <span className={due > 0 ? 'neg strong' : 'pos strong'}>{due > 0 ? fmtMoney(due) : 'Fully paid ✓'}</span>
      </div>
      </>
      )}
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
  const { state, setState, toast, backend, refresh } = ctx;
  const summary = partySummaries(state, partyType).find((x) => x.party.id === party.id);
  const maxDue = bill ? bill.due : summary?.due || 0;
  const [amount, setAmount] = useState(String(maxDue || ''));
  const [mode, setMode] = useState('Cash');
  const [date, setDate] = useState(todayStr());
  const [error, setError] = useState('');
  const save = useSave();
  const requestId = useRef(newRequestId());

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidNumberText(amount) || !(num(amount) > 0)) return setError('Enter an amount more than ₹0');
    if (num(amount) > maxDue) return setError(`Amount cannot be more than the due ${fmtMoney(maxDue)}`);
    setError('');
    try {
      await save.run(async () => {
        if (backend) {
          await backend.recordPayment({
            partyType, partyId: party.id, amount: num(amount), mode, date,
            billId: bill?.id,
          }, requestId.current);
          await refresh();
        } else {
          setState(
            recordPayment(state, {
              partyType,
              partyId: party.id,
              amount: num(amount),
              mode,
              date,
              billId: bill?.id,
            }),
          );
        }
      });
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
  const { state, isOwner, setState, toast, confirm, backend, refresh } = ctx;
  const [editing, setEditing] = useState<State['payments'][number] | null>(null);
  const save = useSave();
  const payments = state.payments.filter((p) => p.billId === billId);
  if (payments.length === 0) return null;
  const doDelete = async (payment: State['payments'][number]) => {
    const ok = await confirm({
      title: `Delete payment of ${fmtMoney(payment.amount)}?`,
      message: 'The due amount on this bill will increase again.',
      confirmLabel: 'Delete Payment',
      danger: true,
    });
    if (!ok) return;
    try {
      await save.run(async () => {
        if (backend) { await backend.deletePayment(payment.id); await refresh(); }
        else setState(deletePayment(state, payment.id));
      });
      toast('Payment deleted — due updated');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') toast(err.message, 'error');
    }
  };
  return (
    <div className="card">
      <h2>Payments for this bill</h2>
      {payments.slice(0, 100).map((p) => (
        <div key={p.id} className="list-row">
          <span>{fmtDate(p.date)} · {p.mode}{p.note ? ` · ${p.note}` : ''}</span>
          <span className="row-actions">
            <span className="strong">{fmtMoney(p.amount)}</span>
            {isOwner && p.mode !== 'Sales Return' && p.mode !== 'Customer Advance' && (
              <>
                <button className="btn secondary small" onClick={() => setEditing(p)}>Edit</button>
                <button className="btn danger small" onClick={() => doDelete(p)} disabled={save.busy}>Delete</button>
              </>
            )}
          </span>
        </div>
      ))}
      {editing && <PaymentEditModal ctx={ctx} payment={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- Purchases

function Purchases({ ctx }: { ctx: Ctx }) {
  const { state, go } = ctx;
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showCount, setShowCount] = useState(100);
  const dateError = from && to && from > to ? 'From date is after To date — fix the dates to see bills.' : '';
  const purchases = [...state.purchases]
    .filter((p) => p.status !== 'deleted')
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
      {dateError && <div className="error-box">{dateError}</div>}
      {purchases.length > showCount && <button className="btn secondary" onClick={() => setShowCount((c) => c + 200)}>Show more purchases ({showCount} of {purchases.length})</button>}
      {purchases.length === 0 && !dateError && (
        <EmptyState icon="⇤" title="No purchases found" sub="Stock you buy from suppliers will appear here."
          actionLabel="+ New Purchase" onAction={() => go('purchase-new')} />
      )}
      {purchases.length > 0 && (
        <div className="card" style={{ padding: '4px 16px' }}>
          {purchases.slice(0, showCount).map((p) => {
            const due = billDue(state, p);
            return (
              <button key={p.id} className="list-row" onClick={() => go('purchase', p.id)}>
                <span>
                  <span className="strong">{p.supplierName}</span>{' '}
                  <DueBadge total={p.total} due={due} status={p.status} />
                  <br />
                  <span className="muted small">
                    {fmtDate(p.date)} · Bill {p.billNo} · {p.items.length} item{p.items.length === 1 ? '' : 's'}{p.editedAt ? ' · Edited' : ''}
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
  const { state, user, setState, go, toast, backend, refresh } = ctx;
  const draftKey = 'rtc-draft-purchase';
  const draft = !prefill ? loadDraft<any>(draftKey) : null;
  const [supplierName, setSupplierName] = useState(prefill?.supplierName || draft?.supplierName || '');
  const [supplierPhone, setSupplierPhone] = useState(prefill?.supplierPhone || draft?.supplierPhone || '');
  const knownSupplier = findPartyByPhone(state, 'supplier', supplierPhone);
  const supplierDue = knownSupplier ? partyDue(state, 'supplier', knownSupplier.id) : 0;
  const autoNameRef = useRef('');
  const onSupplierPhone = (v: string) => {
    setSupplierPhone(v);
    const found = findPartyByPhone(state, 'supplier', v);
    if (found) {
      const nm = found.name === found.phone ? '' : found.name;
      autoNameRef.current = nm;
      setSupplierName(nm);
    } else if (supplierName === autoNameRef.current) {
      autoNameRef.current = '';
      setSupplierName('');
    }
  };
  const [date, setDate] = useState(prefill?.date || draft?.date || todayStr());
  const [billNo, setBillNo] = useState(prefill?.billNo || draft?.billNo || '');
  const editPurchase = prefill?.editPurchaseId
    ? state.purchases.find((x) => x.id === prefill.editPurchaseId)
    : undefined;
  const [rows, setRows] = useState<ItemRow[]>(() =>
    normalizePurchaseRows(
      state,
      prefill?.items?.length ? prefill.items : draft?.rows?.length ? draft.rows : [{ code: '', label: '', qty: '', rate: '' }],
    ),
  );
  const [discount, setDiscount] = useState(prefill?.discount || draft?.discount || '');
  const [paid, setPaid] = useState(prefill?.paid || draft?.paid || '');
  const [paymentMode, setPaymentMode] = useState(prefill?.paymentMode || draft?.paymentMode || 'Cash');
  const [error, setError] = useState('');
  const save = useSave();
  const requestId = useRef(newRequestId());
  useEffect(() => {
    if (!prefill) saveDraft(draftKey, { supplierName, supplierPhone, date, billNo, rows, discount, paid, paymentMode });
  }, [supplierName, supplierPhone, date, billNo, rows, discount, paid, paymentMode, prefill]);

  const subtotal = round2(rows.reduce((a, r) => a + num(r.qty) * num(r.rate), 0));
  const total = round2(Math.max(subtotal - num(discount), 0));
  const due = round2(Math.max(total - num(paid), 0));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!normalizePartyPhone(supplierPhone)) {
      setError('Enter the supplier mobile number (10 digits)');
      const el = document.querySelector<HTMLElement>('[data-field="supplier-phone"]');
      if (el) focusEnterField(el);
      return;
    }
    try {
      const items = rowsToItems(ctx, rows);
      const purchase = await save.run(async () => {
        const paidAmount = paymentMode === 'Credit' && paid === '' ? 0 : num(paid);
        if (backend) {
          if (editPurchase) {
            await backend.updatePurchase(editPurchase.id, {
              supplierName, supplierPhone, date, billNo, items,
              discount: num(discount), paid: paidAmount, paymentMode,
            });
            await refresh();
            return { id: editPurchase.id, supplierName: supplierName.trim() || supplierPhone };
          }
          const id = await backend.createPurchase({
            supplierName, supplierPhone, date, billNo, items,
            discount: num(discount), paid: paidAmount, paymentMode,
          }, requestId.current);
          await refresh();
          return { id, supplierName: supplierName.trim() || supplierPhone };
        }
        if (editPurchase) {
          const next = updatePurchase(state, editPurchase.id, {
            supplierName, supplierPhone, date, billNo, items,
            discount: num(discount), paid: paidAmount, paymentMode,
            createdBy: user.name,
          });
          setState(next);
          const updated = next.purchases.find((x) => x.id === editPurchase.id);
          if (!updated) throw new Error('Purchase saved but could not be loaded.');
          return updated;
        }
        const result = addPurchase(state, {
          supplierName,
          supplierPhone,
          date,
          billNo,
          items,
          discount: num(discount),
          paid: paidAmount,
          paymentMode,
          createdBy: user.name,
        });
        setState(result.state);
        return result.purchase;
      });
      clearDraft(draftKey);
      toast(editPurchase
        ? 'Purchase updated — stock and average price recalculated'
        : `Purchase saved · ${purchase.supplierName} — stock updated`);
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
          <h1>{editPurchase ? `Edit Purchase ${editPurchase.billNo}` : 'New Purchase'}</h1>
          <div className="sub">Stock and average purchase price update automatically.</div>
        </div>
      </div>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <div className="card">
          <h2>Supplier &amp; Bill</h2>
          <div className="form-grid">
            <Field
              label="Supplier mobile number" hint="required"
              helper={knownSupplier
                ? `Existing supplier${supplierDue > 0 ? ` · ${fmtMoney(supplierDue)} due to pay` : ' · no dues'}`
                : supplierPhone && normalizePartyPhone(supplierPhone)
                  ? 'New supplier — will be saved with this number'
                  : 'Supplier is identified by mobile number'}
            >
              <input
                className="input input-lg" type="tel" inputMode="numeric" autoComplete="tel"
                value={supplierPhone} onChange={(e) => onSupplierPhone(e.target.value)}
                placeholder="10-digit mobile number" required data-field="supplier-phone"
                autoFocus={!prefill?.items?.length}
              />
            </Field>
            <Field label="Supplier name" hint={knownSupplier && knownSupplier.name !== knownSupplier.phone ? 'existing — edit in Suppliers to rename' : 'optional'}>
              <input className="input input-lg" value={supplierName} readOnly={!!knownSupplier && knownSupplier.name !== knownSupplier.phone} onChange={(e) => setSupplierName(e.target.value)} placeholder="e.g. Patel Building Materials" />
            </Field>
            <DateField label="Purchase date" value={date} onChange={setDate} />
            <Field label="Supplier bill no">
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
            <SaveButton phase={save.phase} label={editPurchase ? 'Save Purchase Changes' : 'Save Purchase'} />
            <button className="btn secondary" type="button" onClick={() => { clearDraft(draftKey); go('purchases'); }} disabled={save.busy}>Cancel</button>
          </div>
        </div>
        <div className="sticky-total-bar">
          <span className="sticky-figures">
            <span>Total <strong>{fmtMoney(total)}</strong></span>
            <span className={due > 0 ? 'neg' : 'pos'}>{due > 0 ? `Due ${fmtMoney(due)}` : 'Fully paid'}</span>
          </span>
          <SaveButton phase={save.phase} label={editPurchase ? 'Save Changes' : 'Save Purchase'} className="btn sticky-save" />
        </div>
      </form>
    </div>
  );
}

function PurchaseDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, confirm, backend, refresh } = ctx;
  const [showPay, setShowPay] = useState(false);
  const [error, setError] = useState('');
  const save = useSave();
  const purchase = state.purchases.find((p) => p.id === id);
  if (!purchase) {
    return <div className="empty"><p>Purchase not found.</p><button className="btn" onClick={() => go('purchases')}>Back to Purchases</button></div>;
  }
  const due = billDue(state, purchase);
  const supplier = state.suppliers.find((s) => s.id === purchase.supplierId);

  const doDelete = async () => {
    const ok = await confirm({
      title: 'Delete this purchase?',
      message: 'Delete = remove this purchase, take its stock back out and recalculate average price. If some stock is already sold, delete will be blocked.',
      confirmLabel: 'Delete Purchase',
      danger: true,
    });
    if (!ok) return;
    setError('');
    try {
      await save.run(async () => {
        if (backend) {
          await backend.deletePurchase(purchase.id);
          await refresh();
        } else {
          setState(deletePurchase(state, purchase.id));
        }
      });
      toast('Purchase deleted — stock reversed');
      go('purchases');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  const doEdit = () => {
    go('purchase-new', undefined, {
      editPurchaseId: purchase.id,
      supplierName: purchase.supplierName === supplier?.phone ? '' : purchase.supplierName,
      supplierPhone: supplier?.phone || '',
      date: purchase.date,
      billNo: purchase.billNo,
      paid: String(purchase.paid),
      paymentMode: purchase.paymentMode,
      items: purchase.items.map((it) => {
        const prod = state.products.find((x) => x.id === it.productId);
        return { code: prod?.code || '', productId: prod?.id, label: prod ? productDisplayName(prod) : it.productName, qty: String(it.qty), rate: String(it.rate) };
      }),
      discount: purchase.discount ? String(purchase.discount) : '',
    } satisfies BillPrefill);
  };

  const repeat = () => {
    go('purchase-new', undefined, {
      supplierName: purchase.supplierName,
      supplierPhone: supplier?.phone || '',
      items: purchase.items.map((it) => {
        const prod = state.products.find((x) => x.id === it.productId);
        return { code: prod?.code || '', productId: prod?.id, label: prod ? productDisplayName(prod) : it.productName, qty: String(it.qty), rate: String(it.rate) };
      }),
      discount: purchase.discount ? String(purchase.discount) : '',
    } satisfies BillPrefill);
  };

  return (
    <div>
      <button className="back-link" onClick={() => go('purchases')}>← Purchases</button>
      <div className="page-head">
        <div>
          <h1>{purchase.supplierName} {purchase.status === 'void' && <span className="badge red">VOID</span>}{purchase.status === 'deleted' && <span className="badge red">DELETED</span>}{purchase.editedAt && <span className="badge amber">Edited</span>}</h1>
          <div className="sub">{fmtDate(purchase.date)} · Supplier bill {purchase.billNo} · Entered by {purchase.createdBy}</div>
        </div>
        <div className="btn-row">
          {due > 0 && supplier && purchase.status === 'active' && <button className="btn" onClick={() => setShowPay(true)}>Pay Supplier</button>}
          <button className="btn secondary" onClick={repeat}>↻ Repeat Purchase</button>
          {isOwner && purchase.status === 'active' && <button className="btn secondary" onClick={doEdit}>Edit Purchase</button>}
          {isOwner && purchase.status === 'active' && <button className="btn danger" onClick={doDelete} disabled={save.busy}>Delete Purchase</button>}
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

// ---------------------------------------------------------------- Orders

function orderNode(state: State, sale: Sale, size: ReceiptSize = 'a4'): ReactNode {
  const cfg = state.settings;
  const due = billDue(state, sale);
  const saleReturns = activeReturnsForSale(state, sale.id);
  const returnedTotal = round2(saleReturns.reduce((a, r) => a + r.total, 0));
  const actualPaid = round2(sale.paid + state.payments
    .filter((p) => p.billId === sale.id
      && p.mode !== 'Sales Return' && p.mode !== 'Customer Advance')
    .reduce((a, p) => a + p.amount, 0));
  const thermal = size !== 'a4';
  return (
    <div className={`order-doc receipt-${size}`}>
      <div className="doc-head">
        <h1>{cfg.shopName}</h1>
      </div>
      <div className="doc-title">ESTIMATE</div>
      {sale.status !== 'active' && <div className="print-status">{sale.status.toUpperCase()}</div>}
      <div className="doc-meta">
        <span><strong>Order No:</strong> {sale.billNo}</span>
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
      <div className="doc-totals">
        <div className="t-row"><span>Subtotal</span><span>{fmtMoney(sale.subtotal)}</span></div>
        {sale.discount > 0 && <div className="t-row"><span>Discount</span><span>-{fmtMoney(sale.discount)}</span></div>}
        <div className="t-row" style={{ fontWeight: 800, fontSize: 16 }}><span>Total</span><span>{fmtMoney(sale.total)}</span></div>
        {returnedTotal > 0 && (
          <>
            <div className="t-row"><span>Less: Sales return ({saleReturns.map((r) => r.returnNo).join(', ')})</span><span>-{fmtMoney(returnedTotal)}</span></div>
            <div className="t-row" style={{ fontWeight: 800, fontSize: 16 }}><span>Net Total</span><span>{fmtMoney(round2(sale.total - returnedTotal))}</span></div>
          </>
        )}
        <div className="t-row"><span>Paid ({sale.paymentMode})</span><span>{fmtMoney(actualPaid)}</span></div>
        {due > 0 && <div className="t-row"><span><strong>Due</strong></span><span><strong>{fmtMoney(due)}</strong></span></div>}
      </div>
      <div className="doc-foot">Thank you for your business!</div>
    </div>
  );
}

function estimateNode(state: State, estimate: Estimate, size: ReceiptSize = 'a4'): ReactNode {
  const cfg = state.settings;
  const thermal = size !== 'a4';
  return (
    <div className={`order-doc receipt-${size}`}>
      <div className="doc-head">
        <h1>{cfg.shopName}</h1>
      </div>
      <div className="doc-title">ESTIMATE</div>
      <div className="doc-meta">
        <span><strong>Estimate No:</strong> {estimate.estimateNo}</span>
        <span><strong>Date:</strong> {fmtDate(estimate.date)}</span>
      </div>
      <div style={{ marginBottom: 12 }}>
        <strong>Customer:</strong> {estimate.customerName}
        {estimate.customerPhone ? ` · ${estimate.customerPhone}` : ''}
      </div>
      <table>
        <thead>
          <tr>{!thermal && <th>#</th>}<th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr>
        </thead>
        <tbody>
          {estimate.items.map((it, i) => (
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
      <div className="doc-totals">
        <div className="t-row"><span>Subtotal</span><span>{fmtMoney(estimate.subtotal)}</span></div>
        {estimate.discount > 0 && <div className="t-row"><span>Discount</span><span>-{fmtMoney(estimate.discount)}</span></div>}
        <div className="t-row" style={{ fontWeight: 800, fontSize: 16 }}><span>Estimate Total</span><span>{fmtMoney(estimate.total)}</span></div>
      </div>
      <div className="doc-foot">
        This is an estimate, not an order. Valid for {estimate.validityDays} day(s) from {fmtDate(estimate.date)}.
      </div>
    </div>
  );
}

function Estimates({ ctx }: { ctx: Ctx }) {
  const { state, go } = ctx;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'open' | 'converted' | 'expired' | 'cancelled'>('all');
  const q = query.trim().toLowerCase();
  const estimates = [...(state.estimates || [])]
    .sort((a, b) => b.date.localeCompare(a.date) || b.estimateNo.localeCompare(a.estimateNo))
    .filter((e) => filter === 'all' || estimateStatus(e) === filter)
    .filter((e) => !q
      || e.estimateNo.toLowerCase().includes(q)
      || e.customerName.toLowerCase().includes(q)
      || e.customerPhone.includes(q.replace(/\D/g, '') || q));
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Estimates</h1>
          <div className="sub">Quotations — no stock or dues change until converted to an order.</div>
        </div>
        <button
          className="btn"
          onClick={() => go('sale-new', undefined, { docType: 'estimate' })}
        >
          + New Estimate
        </button>
      </div>
      <div className="card">
        <input
          className="input input-lg" value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by mobile number, name or EST number…"
          aria-label="Search estimates"
        />
        <div className="chip-row" style={{ marginTop: 12 }}>
          {([
            ['all', 'All'], ['open', 'Open'], ['converted', 'Converted'],
            ['expired', 'Expired'], ['cancelled', 'Cancelled'],
          ] as const).map(([value, label]) => (
            <button
              key={value} type="button"
              className={`chip${filter === value ? ' active' : ''}`}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {estimates.length === 0 ? (
        <div className="empty card">
          <p>No estimates found.</p>
          <button className="btn" onClick={() => go('sale-new', undefined, { docType: 'estimate' })}>
            Create estimate
          </button>
        </div>
      ) : (
        <div className="card list-card">
          {estimates.slice(0, 100).map((e) => {
            const status = estimateStatus(e);
            const age = estimateAgeDays(e);
            return (
              <button key={e.id} className="list-row" onClick={() => go('estimate', e.id)}>
                <span className="list-main">
                  <strong>{e.estimateNo} · {e.customerName}</strong>
                  <span className="muted small">
                    {e.customerPhone} · {fmtDate(e.date)} · {age === 0 ? 'today' : `${age} day(s) old`}
                    {e.convertedBillNo ? ` · Order ${e.convertedBillNo}` : ''}
                  </span>
                </span>
                <span className="list-side">
                  <strong>{fmtMoney(e.total)}</strong>
                  <span className={`badge status-${status}`}>
                    {status[0].toUpperCase() + status.slice(1)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EstimateDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, printDoc, confirm, backend, refresh } = ctx;
  const [error, setError] = useState('');
  const [receiptSize, setReceiptSize] = useState<ReceiptSize>(state.settings.receiptSize || 'a4');
  const save = useSave();
  const estimate = (state.estimates || []).find((e) => e.id === id);
  if (!estimate) {
    return <div className="empty"><p>Estimate not found.</p><button className="btn" onClick={() => go('estimates')}>Back to Estimates</button></div>;
  }
  const status = estimateStatus(estimate);
  const age = estimateAgeDays(estimate);
  const shareText = estimateShareText(state, estimate);
  const waLink = whatsappLink(estimate.customerPhone, shareText);
  const canConvert = estimate.status === 'open';
  const canEdit = estimate.status === 'open';

  const doCancel = async () => {
    const ok = await confirm({
      title: `Cancel estimate ${estimate.estimateNo}?`,
      message: 'The estimate will be marked cancelled. Stock and dues are not affected.',
      confirmLabel: 'Cancel Estimate',
      danger: true,
    });
    if (!ok) return;
    try {
      await save.run(async () => {
        if (backend) { await backend.cancelEstimate(estimate.id); await refresh(); }
        else setState(cancelEstimate(state, estimate.id));
      });
      toast('Estimate cancelled');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  const doDelete = async () => {
    const ok = await confirm({
      title: `Delete estimate ${estimate.estimateNo}?`,
      message: 'This estimate will be removed. Converted estimates cannot be deleted.',
      confirmLabel: 'Delete Estimate',
      danger: true,
    });
    if (!ok) return;
    try {
      await save.run(async () => {
        if (backend) { await backend.deleteEstimate(estimate.id); await refresh(); }
        else setState(deleteEstimate(state, estimate.id));
      });
      toast('Estimate deleted');
      go('estimates');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      toast('Estimate text copied');
    } catch {
      toast('Could not copy on this device', 'error');
    }
  };

  return (
    <div>
      <button className="back-link" onClick={() => go('estimates')}>← Estimates</button>
      <div className="page-head">
        <div>
          <h1>Estimate {estimate.estimateNo}</h1>
          <div className="sub">
            {fmtDate(estimate.date)} · {age === 0 ? 'today' : `${age} day(s) old`}
            {' · '}valid {estimate.validityDays} day(s)
            {estimate.editedAt ? ' · Edited' : ''}
          </div>
        </div>
        <span className={`badge status-${status}`}>
          {status[0].toUpperCase() + status.slice(1)}
        </span>
      </div>
      {error && <div className="error-box">{error}</div>}
      <div className="card">
        <div className="detail-grid">
          <div><span className="muted small">Customer</span><strong>{estimate.customerName}</strong></div>
          <div><span className="muted small">Mobile</span><strong>{estimate.customerPhone}</strong></div>
          <div><span className="muted small">Created by</span><strong>{estimate.createdBy || '—'}</strong></div>
          {estimate.convertedBillNo && (
            <div>
              <span className="muted small">Converted order</span>
              <button
                className="link-button"
                onClick={() => estimate.convertedSaleId && go('sale', estimate.convertedSaleId)}
              >
                {estimate.convertedBillNo}
                {estimate.conversionBasis ? ` (${estimate.conversionBasis} rates)` : ''}
              </button>
            </div>
          )}
        </div>
        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table className="table">
            <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {estimate.items.map((it, i) => (
                <tr key={i}>
                  <td>{it.productName}</td>
                  <td className="num">{fmtQty(it.qty)}</td>
                  <td className="num">{fmtMoney(it.rate)}</td>
                  <td className="num">{fmtMoney(it.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="totals" style={{ marginTop: 12 }}>
          <div className="t-row"><span>Subtotal</span><span>{fmtMoney(estimate.subtotal)}</span></div>
          {estimate.discount > 0 && <div className="t-row"><span>Discount</span><span>-{fmtMoney(estimate.discount)}</span></div>}
          <div className="t-row grand"><span>Estimate total</span><span>{fmtMoney(estimate.total)}</span></div>
        </div>
        <p className="muted small">This is an estimate, not an order. Stock and dues change only after conversion.</p>
      </div>

      <div className="card">
        <h2>Print / Share</h2>
        <div className="form-grid">
          <Field label="Print size">
            <Segmented
              options={['a4', '80mm', '58mm']} value={receiptSize}
              onChange={(v) => setReceiptSize(v as ReceiptSize)}
              ariaLabel="Print size"
            />
          </Field>
        </div>
        <div className="btn-row" style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => printDoc(estimateNode(state, estimate, receiptSize))}>Print Estimate</button>
          {waLink && <a className="btn secondary" href={waLink} target="_blank" rel="noreferrer">WhatsApp Estimate</a>}
          <button className="btn secondary" onClick={copyText}>Copy Text</button>
        </div>
      </div>

      <div className="card">
        <h2>Actions</h2>
        <div className="btn-row">
          {canConvert && (
            <button
              className="btn"
              onClick={() => go('sale-new', undefined, {
                docType: 'order',
                convertEstimateId: estimate.id,
                customerName: estimate.customerName === estimate.customerPhone ? '' : estimate.customerName,
                customerPhone: estimate.customerPhone,
                discount: estimate.discount ? String(estimate.discount) : '',
                items: estimate.items.map((it) => {
                  const product = state.products.find((x) => x.id === it.productId);
                  return {
                    label: product ? productLabel(product) : it.productName,
                    qty: String(it.qty),
                    rate: String(it.rate),
                  };
                }),
              })}
            >
              Convert to Order
            </button>
          )}
          {canEdit && (
            <button
              className="btn secondary"
              onClick={() => go('sale-new', undefined, {
                docType: 'estimate',
                editEstimateId: estimate.id,
                customerName: estimate.customerName === estimate.customerPhone ? '' : estimate.customerName,
                customerPhone: estimate.customerPhone,
                date: estimate.date,
                validityDays: String(estimate.validityDays),
                discount: estimate.discount ? String(estimate.discount) : '',
                items: estimate.items.map((it) => {
                  const product = state.products.find((x) => x.id === it.productId);
                  return {
                    label: product ? productLabel(product) : it.productName,
                    qty: String(it.qty),
                    rate: String(it.rate),
                  };
                }),
              })}
            >
              Edit Estimate
            </button>
          )}
          {canEdit && <button className="btn secondary" onClick={doCancel} disabled={save.busy}>Cancel Estimate</button>}
          {isOwner && estimate.status !== 'converted' && (
            <button className="btn danger" onClick={doDelete} disabled={save.busy}>Delete Estimate</button>
          )}
          {estimate.status === 'converted' && (
            <p className="muted small" style={{ margin: 0 }}>
              Converted estimates are kept so the order link stays intact.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Sales({ ctx }: { ctx: Ctx }) {
  const { state, go } = ctx;
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showCount, setShowCount] = useState(100);
  const dateError = from && to && from > to ? 'From date is after To date — fix the dates to see bills.' : '';
  const sales = [...state.sales]
    .filter((s) => s.status !== 'deleted')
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
          <h1>Orders</h1>
          <div className="sub">Orders made for customers</div>
        </div>
        <button className="btn" onClick={() => go('sale-new')}>+ New Order</button>
      </div>
      <div className="toolbar">
        <input className="input grow" placeholder="Search customer, order no or phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
      </div>
      {dateError && <div className="error-box">{dateError}</div>}
      {sales.length > showCount && <button className="btn secondary" onClick={() => setShowCount((c) => c + 200)}>Show more sales ({showCount} of {sales.length})</button>}
      {sales.length === 0 && !dateError && (
        <EmptyState icon="🧾" title="No orders found" sub="Orders you make for customers will appear here."
          actionLabel="+ New Order" onAction={() => go('sale-new')} />
      )}
      {sales.length > 0 && (
        <div className="card" style={{ padding: '4px 16px' }}>
          {sales.slice(0, showCount).map((s) => {
            const due = billDue(state, s);
            const retStatus = orderReturnStatus(state, s);
            const net = netOrderTotal(state, s);
            return (
              <div key={s.id} className="list-row order-row">
                <button className="order-row-main" onClick={() => go('sale', s.id)}>
                  <span>
                    <span className="strong">{s.billNo}</span> · {s.customerName}{' '}
                    <DueBadge total={s.total} due={due} status={s.status} />
                    {retStatus === 'partial' && <span className="badge amber">Partially Returned</span>}
                    {retStatus === 'full' && <span className="badge amber">Fully Returned</span>}
                    <br />
                    <span className="muted small">
                      {fmtDate(s.date)} · {s.items.length} item{s.items.length === 1 ? '' : 's'} · {s.paymentMode}{s.editedAt ? ' · Edited' : ''}
                      {retStatus !== 'none' ? ` · net ${fmtMoney(net)}` : ''}
                    </span>
                  </span>
                  <span className="strong">{fmtMoney(s.total)}</span>
                </button>
                {s.status === 'active' && retStatus !== 'full' && (
                  <button className="btn secondary small" onClick={() => go('return-new', s.id)}>
                    Return Items
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SaleNew({ ctx, prefill }: { ctx: Ctx; prefill?: BillPrefill }) {
  const { state, user, setState, go, toast, printDoc, backend, refresh } = ctx;
  const draftKey = 'rtc-draft-sale';
  const draft = !prefill ? loadDraft<any>(draftKey) : null;
  const [customerName, setCustomerName] = useState(prefill?.customerName || draft?.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(prefill?.customerPhone || draft?.customerPhone || '');
  const [date, setDate] = useState(prefill?.date || draft?.date || todayStr());
  const [docType, setDocType] = useState<'order' | 'estimate'>(
    prefill?.docType || (draft?.docType === 'estimate' ? 'estimate' : 'order'),
  );
  const [validityDays, setValidityDays] = useState(prefill?.validityDays || draft?.validityDays || '7');
  const [priceBasis, setPriceBasis] = useState<'estimate' | 'current'>('estimate');
  const convertEstimate = prefill?.convertEstimateId
    ? (state.estimates || []).find((e) => e.id === prefill.convertEstimateId)
    : undefined;
  const editSale = prefill?.editSaleId
    ? state.sales.find((x) => x.id === prefill.editSaleId)
    : undefined;
  const editEstimate = prefill?.editEstimateId
    ? (state.estimates || []).find((e) => e.id === prefill.editEstimateId)
    : undefined;
  const rateChanges = convertEstimate
    ? estimateRateChanges(state, convertEstimate)
    : [];
  const [rows, setRows] = useState<ItemRow[]>(
    prefill?.items?.length ? prefill.items : draft?.rows?.length ? draft.rows : [{ label: '', qty: '', rate: '' }],
  );
  const [discount, setDiscount] = useState(prefill?.discount || draft?.discount || '');
  const [paid, setPaid] = useState(prefill?.paid || draft?.paid || '');
  const [paymentMode, setPaymentMode] = useState(prefill?.paymentMode || draft?.paymentMode || 'Cash');
  const [error, setError] = useState('');
  const [sku, setSku] = useState('');
  const [skuError, setSkuError] = useState('');
  const save = useSave();
  const requestId = useRef(newRequestId());
  useEffect(() => {
    if (!prefill) saveDraft(draftKey, { customerName, customerPhone, date, docType, validityDays, rows, discount, paid, paymentMode });
  }, [customerName, customerPhone, date, docType, validityDays, rows, discount, paid, paymentMode, prefill]);

  const subtotal = round2(rows.reduce((a, r) => a + num(r.qty) * num(r.rate), 0));
  const total = round2(Math.max(subtotal - num(discount), 0));
  const due = round2(Math.max(total - num(paid), 0));
  const estimateRatesTotal = convertEstimate
    ? round2(Math.max(convertEstimate.subtotal - num(discount), 0))
    : 0;
  const currentRatesTotal = convertEstimate
    ? round2(Math.max(
        rateChanges.reduce((a, c) => a + c.qty * c.currentRate, 0) - num(discount),
        0,
      ))
    : 0;
  const applyPriceBasis = (basis: 'estimate' | 'current') => {
    setPriceBasis(basis);
    if (!convertEstimate) return;
    setRows(rows.map((r) => {
      const product = resolveRowProduct(state, r);
      if (!product) return r;
      const change = rateChanges.find((c) => c.productId === product.id);
      if (!change) return r;
      return {
        ...r,
        rate: String(basis === 'estimate' ? change.estimateRate : change.currentRate),
      };
    }));
  };
  const recents = useMemo(() => recentCustomers(state, 5), [state]);
  const knownCustomer = findPartyByPhone(state, 'customer', customerPhone);
  const customerDue = knownCustomer ? partyDue(state, 'customer', knownCustomer.id) : 0;
  const autoNameRef = useRef('');
  const onCustomerPhone = (v: string) => {
    setCustomerPhone(v);
    const found = findPartyByPhone(state, 'customer', v);
    if (found) {
      const nm = found.name === found.phone ? '' : found.name;
      autoNameRef.current = nm;
      setCustomerName(nm);
    } else if (customerName === autoNameRef.current) {
      autoNameRef.current = '';
      setCustomerName('');
    }
  };

  /** Tap-to-add: increments qty if the product is already on the bill. */
  const tapAdd = (product: Product): number => {
    const label = productLabel(product);
    const existing = rows.findIndex((r) => resolveRowProduct(state, r)?.id === product.id);
    if (existing >= 0) {
      setRows(rows.map((r, i) => (i === existing ? { ...r, qty: String(num(r.qty) + 1) } : r)));
      setError('');
      return existing;
    }
    const emptyIdx = rows.findIndex((r) => !r.label.trim());
    const newRow = { code: product.code, productId: product.id, label, qty: '1', rate: String(product.sellingPrice) };
    setRows(emptyIdx >= 0 ? rows.map((r, i) => (i === emptyIdx ? newRow : r)) : [...rows, newRow]);
    setError('');
    return emptyIdx >= 0 ? emptyIdx : rows.length;
  };

  const skuAdd = () => {
    const code = sku.trim().toLowerCase();
    if (!code) { setSkuError('Type a product code first, then press Add.'); return; }
    const product = state.products.find(
      (x) => !x.archived && (x.code.toLowerCase() === code || x.name.toLowerCase() === code),
    );
    if (!product) {
      setSkuError(`No product with code “${sku.trim()}”. Check the code or search below.`);
      return;
    }
    setSkuError('');
    setSku('');
    const idx = tapAdd(product);
    toast(`${productDisplayName(product)} added`, 'info');
    window.setTimeout(() => {
      const el = document.getElementById(`item-qty-sale-${idx}`);
      if (el) focusEnterField(el);
    }, 40);
  };

  const doSave = async (andPrint: boolean) => {
    setError('');
    if (!normalizePartyPhone(customerPhone)) {
      setError('Enter the customer mobile number (10 digits)');
      const el = document.querySelector<HTMLElement>('[data-field="customer-phone"]');
      if (el) focusEnterField(el);
      return;
    }
    try {
      const items = rowsToItems(ctx, rows);
      if (docType === 'estimate') {
        const input = {
          customerName, customerPhone, date,
          validityDays: Math.max(1, Math.round(num(validityDays)) || 7),
          items, discount: num(discount), createdBy: user.name,
        };
        const result = await save.run(async () => {
          if (backend) {
            if (editEstimate) {
              await backend.updateEstimate(editEstimate.id, input);
              const fresh = await refresh();
              const estimate = (fresh.estimates || []).find((e) => e.id === editEstimate.id);
              if (!estimate) throw new Error('Estimate saved but could not be loaded.');
              return { state: fresh, estimate };
            }
            const created = await backend.createEstimate(input, requestId.current);
            const fresh = await refresh();
            const estimate = (fresh.estimates || []).find((e) => e.id === created.id);
            if (!estimate) throw new Error('Estimate saved but could not be loaded. Open Estimates to see it.');
            return { state: fresh, estimate };
          }
          const r = editEstimate
            ? { state: updateEstimate(state, editEstimate.id, input),
                estimate: undefined as Estimate | undefined }
            : addEstimate(state, input);
          setState(r.state);
          const estimate = r.estimate
            || (r.state.estimates || []).find((e) => e.id === editEstimate?.id);
          if (!estimate) throw new Error('Estimate saved but could not be loaded.');
          return { state: r.state, estimate };
        });
        clearDraft(draftKey);
        toast(`Estimate saved · ${result.estimate.estimateNo}`);
        go('estimate', result.estimate.id);
        if (andPrint) printDoc(estimateNode(result.state, result.estimate, result.state.settings.receiptSize || 'a4'));
        return;
      }
      const result = await save.run(async () => {
        const paidAmount = paymentMode === 'Credit' && paid === '' ? 0 : num(paid);
        if (backend) {
          if (editSale) {
            await backend.updateSale(editSale.id, {
              customerName, customerPhone, date, items,
              discount: num(discount), paid: paidAmount, paymentMode,
            });
            const fresh = await refresh();
            const sale = fresh.sales.find((x) => x.id === editSale.id);
            if (!sale) throw new Error('Order saved but could not be loaded.');
            return { state: fresh, sale };
          }
          const created = await backend.createSale({
            customerName, customerPhone, date, items,
            discount: num(discount), paid: paidAmount, paymentMode,
            estimateId: convertEstimate?.id,
            priceBasis: convertEstimate ? priceBasis : undefined,
          }, requestId.current);
          const fresh = await refresh();
          const sale = fresh.sales.find((x) => x.id === created.id);
          if (!sale) throw new Error('Order saved but could not be loaded. Open Orders to see it.');
          return { state: fresh, sale };
        }
        if (editSale) {
          const next = updateSale(state, editSale.id, {
            customerName, customerPhone, date, items,
            discount: num(discount), paid: paidAmount, paymentMode,
            createdBy: user.name,
          });
          setState(next);
          const sale = next.sales.find((x) => x.id === editSale.id);
          if (!sale) throw new Error('Order saved but could not be loaded.');
          return { state: next, sale };
        }
        const r = addSale(state, {
          customerName,
          customerPhone,
          date,
          items,
          discount: num(discount),
          paid: paidAmount,
          paymentMode,
          createdBy: user.name,
          estimateId: convertEstimate?.id,
          priceBasis: convertEstimate ? priceBasis : undefined,
        });
        setState(r.state);
        return r;
      });
      clearDraft(draftKey);
      toast(editSale
        ? `Order updated · ${result.sale.billNo}`
        : convertEstimate
          ? `Order saved · ${result.sale.billNo} · estimate converted`
          : `Order saved · ${result.sale.billNo}`);
      go('sale', result.sale.id);
      if (andPrint) printDoc(orderNode(result.state, result.sale, result.state.settings.receiptSize || 'a4'));
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <div className="bill-form-page">
      <button className="back-link" onClick={() => go(
        docType === 'estimate' || convertEstimate ? 'estimates' : 'sales',
      )}>
        ← {docType === 'estimate' || convertEstimate ? 'Estimates' : 'Orders'}
      </button>
      <div className="page-head">
        <div>
          <h1>
            {editSale ? `Edit Order ${editSale.billNo}`
              : editEstimate ? `Edit Estimate ${editEstimate.estimateNo}`
              : convertEstimate ? `Convert ${convertEstimate.estimateNo} to Order`
              : docType === 'estimate' ? 'New Estimate'
              : 'New Order'}
          </h1>
          <div className="sub">
            {docType === 'estimate'
              ? 'Quotation only — stock and dues do not change.'
              : 'Enter product code, add items, save — order in seconds.'}
          </div>
        </div>
      </div>
      {!editSale && !editEstimate && !convertEstimate && (
        <div className="doc-toggle" role="group" aria-label="Document type">
          <button
            type="button"
            className={docType === 'order' ? 'active' : ''}
            onClick={() => setDocType('order')}
          >
            Order
          </button>
          <button
            type="button"
            className={docType === 'estimate' ? 'active' : ''}
            onClick={() => setDocType('estimate')}
          >
            Estimate
          </button>
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); doSave(false); }}>
        {error && <div className="error-box">{error}</div>}

        {convertEstimate && (
          <div className="card convert-card">
            <h2>Rates: estimate vs today</h2>
            <p className="muted small">
              Estimate {convertEstimate.estimateNo} · {fmtDate(convertEstimate.date)}
              {' · '}{estimateAgeDays(convertEstimate)} day(s) old.
              Stock is checked when you save the order.
            </p>
            <div className="rate-change-list">
              {rateChanges.map((c) => (
                <div key={c.productId} className={`rate-change-row${c.changed ? ' changed' : ''}`}>
                  <span>
                    <strong>{c.productName}</strong>
                    <span className="muted small"> × {fmtQty(c.qty)}</span>
                  </span>
                  <span className="rate-change-values">
                    {c.changed ? (
                      <>
                        {fmtMoney(c.estimateRate)} → <strong>{fmtMoney(c.currentRate)}</strong>
                        <span className={c.currentRate > c.estimateRate ? 'neg' : 'pos'}>
                          {' '}({c.currentRate > c.estimateRate ? '+' : ''}
                          {fmtMoney(round2(c.currentRate - c.estimateRate))})
                        </span>
                      </>
                    ) : (
                      <span className="muted">{fmtMoney(c.estimateRate)} · same</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
            <div className="convert-totals">
              <span>Estimate rates total <strong>{fmtMoney(estimateRatesTotal)}</strong></span>
              <span>Current rates total <strong>{fmtMoney(currentRatesTotal)}</strong></span>
            </div>
            <div className="doc-toggle" role="group" aria-label="Choose rates">
              <button
                type="button"
                className={priceBasis === 'estimate' ? 'active' : ''}
                onClick={() => applyPriceBasis('estimate')}
              >
                Use estimate rates
              </button>
              <button
                type="button"
                className={priceBasis === 'current' ? 'active' : ''}
                onClick={() => applyPriceBasis('current')}
              >
                Use current rates
              </button>
            </div>
            <p className="muted small" style={{ marginBottom: 0 }}>
              You can still change any rate below before saving.
            </p>
          </div>
        )}

        <div className="card">
          <h2>Enter Product Code</h2>
          <div className="sku-row">
            <span className="input-wrap grow">
              <input
                className="input input-lg" value={sku}
                inputMode="numeric" pattern="[0-9]*"
                onChange={(e) => { setSku(e.target.value); setSkuError(''); }}
                data-enter-custom
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (e.ctrlKey || e.metaKey) {
                    const scope = e.currentTarget.closest('form, [data-enter-scope]');
                    if (scope) submitEnterScope(scope);
                  } else if (e.shiftKey) enterNavStep(e.currentTarget, -1);
                  else if (sku.trim()) skuAdd();
                  else enterNavStep(e.currentTarget, 1);
                }}
                placeholder="e.g. 101 — then press Enter"
                aria-label="Enter product code" autoComplete="off" autoFocus
              />
            </span>
            <button type="button" className="btn" onClick={skuAdd}>Add</button>
          </div>
          {skuError && <div className="field-error" style={{ marginTop: 6 }}>{skuError}</div>}
          <p className="muted small" style={{ marginBottom: 0 }}>
            Type the code and press Enter — it jumps to Qty, then Rate, then the next item, like Tally. Enter moves to the next field everywhere; Ctrl+Enter saves.
          </p>
        </div>

        <div className="card">
          <h2>Customer</h2>
          {recents.length > 0 && (
            <div className="chip-row" style={{ marginBottom: 12 }}>
              <span className="muted small" style={{ alignSelf: 'center' }}>Recent:</span>
              {recents.map((c) => (
                <button
                  key={c.phone || c.name} type="button"
                  className={`chip${normalizePartyPhone(customerPhone) === normalizePartyPhone(c.phone) && c.phone ? ' active' : ''}`}
                  onClick={() => { setCustomerPhone(c.phone); setCustomerName(c.name === c.phone ? '' : c.name); }}
                >
                  {c.name && c.name !== c.phone ? c.name : c.phone}
                </button>
              ))}
            </div>
          )}
          <div className="form-grid">
            <Field
              label="Customer mobile number" hint="required"
              helper={knownCustomer
                ? `Existing customer${customerDue > 0 ? ` · ${fmtMoney(customerDue)} due` : ' · no dues'}`
                : customerPhone && normalizePartyPhone(customerPhone)
                  ? 'New customer — will be saved with this number'
                  : 'Customer is identified by mobile number'}
            >
              <input
                className="input input-lg" type="tel" inputMode="numeric" autoComplete="tel"
                value={customerPhone} onChange={(e) => onCustomerPhone(e.target.value)}
                placeholder="10-digit mobile number" required data-field="customer-phone"
              />
            </Field>
            <Field label="Customer name" hint={knownCustomer && knownCustomer.name !== knownCustomer.phone ? 'existing — edit in Customers to rename' : 'optional'}>
              <input className="input input-lg" value={customerName} readOnly={!!knownCustomer && knownCustomer.name !== knownCustomer.phone} onChange={(e) => setCustomerName(e.target.value)} placeholder="Customer name" />
            </Field>
            <DateField label={docType === 'estimate' ? 'Estimate date' : 'Order date'} value={date} onChange={setDate} />
            {docType === 'estimate' ? (
              <Field label="Valid for (days)" helper="Estimate validity shown on print/share">
                <input
                  className="input input-lg" type="number" min="1" inputMode="numeric"
                  value={validityDays} onChange={(e) => setValidityDays(e.target.value)}
                />
              </Field>
            ) : (
              <Field label="Payment mode">
                <Segmented options={['Cash', 'UPI', 'Card', 'Credit', 'Bank Transfer']} value={paymentMode} onChange={setPaymentMode} ariaLabel="Payment mode" />
              </Field>
            )}
          </div>
        </div>

        <div className="card">
          <h2>Items</h2>
          <ItemRows ctx={ctx} mode="sale" rows={rows} setRows={setRows} estimateMode={docType === 'estimate'} originalQtyByProduct={editSale ? Object.fromEntries(editSale.items.map((i) => [i.productId, (editSale.items.filter((x) => x.productId === i.productId).reduce((a, x) => a + x.qty, 0))])) : undefined} />
        </div>

        <div className="card">
          <TotalsBox
            subtotal={subtotal} discount={discount} setDiscount={setDiscount}
            paid={paid} setPaid={setPaid}
            hidePaid={docType === 'estimate'}
            totalLabel={docType === 'estimate' ? 'Estimate total' : 'Total'}
          />
          {docType !== 'estimate' && paid === '' && total > 0 && paymentMode !== 'Credit' && (
            <p className="muted small" style={{ textAlign: 'right' }}>
              Tip: tap <strong>Full</strong> above if the customer paid everything, else {fmtMoney(total)} shows as due.
            </p>
          )}
          <div className="btn-row" style={{ marginTop: 14 }}>
            <SaveButton
              phase={save.phase}
              label={docType === 'estimate'
                ? (editEstimate ? 'Save Estimate Changes' : 'Save Estimate')
                : editSale ? 'Save Order Changes'
                : convertEstimate ? 'Save Order' : 'Save Order'}
            />
            <SaveButton
              phase={save.phase} label="Save & Print" savingLabel="Saving…" savedLabel="Saved"
              className="btn secondary" type="button" onClick={() => doSave(true)}
            />
            <button
              className="btn secondary" type="button"
              onClick={() => go(docType === 'estimate' || convertEstimate ? 'estimates' : 'sales')}
              disabled={save.busy}
            >
              Cancel
            </button>
          </div>
        </div>

        <div className="sticky-total-bar">
          <span className="sticky-figures">
            <span>Total <strong>{fmtMoney(total)}</strong></span>
            {docType === 'estimate'
              ? <span className="muted">No stock change</span>
              : <span className={due > 0 ? 'neg' : 'pos'}>{due > 0 ? `Due ${fmtMoney(due)}` : 'Fully paid'}</span>}
          </span>
          <SaveButton
            phase={save.phase}
            label={docType === 'estimate' ? 'Save Estimate' : editSale ? 'Save Changes' : 'Save Order'}
            className="btn sticky-save"
          />
        </div>
      </form>
    </div>
  );
}

function SaleDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, printDoc, confirm, backend, refresh } = ctx;
  const [showPay, setShowPay] = useState(false);
  const [error, setError] = useState('');
  const [receiptSize, setReceiptSize] = useState<ReceiptSize>(state.settings.receiptSize || 'a4');
  const sale = state.sales.find((s) => s.id === id);
  if (!sale) {
    return <div className="empty"><p>Order not found.</p><button className="btn" onClick={() => go('sales')}>Back to Orders</button></div>;
  }
  const due = billDue(state, sale);
  const customer = sale.customerId ? state.customers.find((c) => c.id === sale.customerId) : undefined;
  const saleReturns = activeReturnsForSale(state, sale.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.returnNo.localeCompare(a.returnNo));
  const returnedTotal = round2(saleReturns.reduce((a, r) => a + r.total, 0));
  const retStatus = orderReturnStatus(state, sale);
  const returnLines = returnableLines(state, sale);
  const actualPaid = round2(sale.paid + state.payments
    .filter((p) => p.billId === sale.id
      && p.mode !== 'Sales Return' && p.mode !== 'Customer Advance')
    .reduce((a, p) => a + p.amount, 0));
  const profit = isOwner
    ? round2(
      (sale.total - returnedTotal)
      - (sale.items.reduce((a, i) => a + i.qty * i.avgCost, 0)
        - saleReturns.reduce((a, r) => a
          + r.items.reduce((x, i) => x + i.qty * i.avgCost, 0), 0)),
    )
    : null;

  const doDelete = async () => {
    const ok = await confirm({
      title: `Delete order ${sale.billNo}?`,
      message: 'Delete = remove this bill, add stock back and remove its dues/profit. The bill number will not be reused.',
      confirmLabel: 'Delete Order',
      danger: true,
    });
    if (!ok) return;
    setError('');
    try {
      if (backend) {
        await backend.deleteSale(sale.id);
        await refresh();
      } else {
        setState(deleteSale(state, sale.id));
      }
      toast('Order deleted — stock added back');
      go('sales');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete order');
    }
  };

  const doEdit = () => {
    go('sale-new', undefined, {
      docType: 'order',
      editSaleId: sale.id,
      customerName: sale.customerName === sale.customerPhone ? '' : sale.customerName,
      customerPhone: sale.customerPhone,
      date: sale.date,
      paid: String(sale.paid),
      paymentMode: sale.paymentMode,
      items: sale.items.map((it) => {
        const prod = state.products.find((x) => x.id === it.productId);
        return { label: prod ? productLabel(prod) : it.productName, qty: String(it.qty), rate: String(it.rate) };
      }),
      discount: sale.discount ? String(sale.discount) : '',
    } satisfies BillPrefill);
  };

  const shareText = billShareText(state, sale);
  const waLink = whatsappLink(sale.customerPhone, shareText);
  const copyBill = async () => {
    if (await copyText(shareText)) toast('Order text copied — paste it anywhere');
    else toast('Could not copy bill text', 'error');
  };

  const repeat = () => {
    go('sale-new', undefined, {
      customerName: sale.customerName === sale.customerPhone ? '' : sale.customerName,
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
    // Print size is a shop setting: owner saves it to the server;
    // employee choice applies to this print only.
    if (backend && isOwner) {
      backend.updateSettings({ receiptSize: size })
        .then(() => refresh())
        .catch((err) => toast(plainError(err), 'error'));
    }
  };

  return (
    <div>
      <button className="back-link" onClick={() => go('sales')}>← Orders</button>
      <div className="page-head">
        <div>
          <h1>Order {sale.billNo} {sale.status === 'void' && <span className="badge red">VOID</span>}{sale.status === 'deleted' && <span className="badge red">DELETED</span>}{sale.editedAt && <span className="badge amber">Edited</span>}{retStatus === 'partial' && <span className="badge amber">Partially Returned</span>}{retStatus === 'full' && <span className="badge amber">Fully Returned</span>}</h1>
          <div className="sub">
            {fmtDate(sale.date)} · {sale.customerName}
            {sale.customerPhone ? ` · ${sale.customerPhone}` : ''} · {sale.paymentMode} · by {sale.createdBy}
          </div>
        </div>
        <div className="btn-row">
          {waLink && sale.status === 'active' && (
            <a className="btn whatsapp-btn" href={waLink} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          )}
          <button className="btn secondary" onClick={copyBill}>Copy Order Text</button>
          <span className="print-group">
            <select
              className="input print-size" value={receiptSize} aria-label="Print size"
              onChange={(e) => chooseReceiptSize(e.target.value as ReceiptSize)}
            >
              <option value="a4">A4 Order</option>
              <option value="80mm">80mm Receipt</option>
              <option value="58mm">58mm Receipt</option>
            </select>
            <button className="btn secondary" onClick={() => printDoc(orderNode(state, sale, receiptSize))}>Print</button>
          </span>
          {due > 0 && customer && sale.status === 'active' && <button className="btn" onClick={() => setShowPay(true)}>Receive Payment</button>}
          {sale.status === 'active' && retStatus !== 'full' && (
            <button className="btn" onClick={() => go('return-new', sale.id)}>Return Items</button>
          )}
          <button className="btn secondary" onClick={repeat}>↻ Repeat Order</button>
          {isOwner && sale.status === 'active' && saleReturns.length === 0 && <button className="btn secondary" onClick={doEdit}>Edit Order</button>}
          {isOwner && sale.status === 'active' && saleReturns.length === 0 && <button className="btn danger" onClick={doDelete}>Delete Order</button>}
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      {due > 0 && !customer && sale.status === 'active' && (
        <div className="info-box">This bill has {fmtMoney(due)} due.</div>
      )}
      {saleReturns.length > 0 && isOwner && (
        <div className="info-box">
          This order has a sales return, so Edit/Delete Order are locked. Delete the return first if the order itself was wrong.
        </div>
      )}
      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th><th className="num">Qty</th><th className="num">Returned</th><th className="num">Rate</th><th className="num">Amount</th>
                {isOwner && <th className="num hide-mobile">Avg cost</th>}
                {isOwner && <th className="num">Profit</th>}
              </tr>
            </thead>
            <tbody>
              {sale.items.map((it, i) => (
                <tr key={i} className="clickable" onClick={() => go('product', it.productId)}>
                  <td>{it.productName}</td>
                  <td className="num">{it.qty}</td>
                  <td className="num">{returnLines[i]?.returnedQty || 0}</td>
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
          {returnedTotal > 0 && (
            <>
              <div className="t-row"><span>Less: Sales returns</span><span>-{fmtMoney(returnedTotal)}</span></div>
              <div className="t-row grand"><span>Net Total</span><span>{fmtMoney(round2(sale.total - returnedTotal))}</span></div>
            </>
          )}
          <div className="t-row"><span>Paid</span><span>{fmtMoney(actualPaid)}</span></div>
          <div className="t-row"><span>Due</span><span className={due > 0 ? 'neg strong' : 'strong'}>{fmtMoney(due)}</span></div>
          {profit !== null && sale.status === 'active' && (
            <div className="t-row">
              <span>Profit on this bill (owner only)</span>
              <span className={`strong ${profit >= 0 ? 'pos' : 'neg'}`}>{fmtMoney(profit)}</span>
            </div>
          )}
        </div>
      </div>
      {saleReturns.length > 0 && (
        <div className="card">
          <h2>Sales Returns against this order</h2>
          {saleReturns.map((r) => (
            <button key={r.id} className="list-row" onClick={() => go('return', r.id)}>
              <span>
                <span className="strong">{r.returnNo}</span> · {fmtDate(r.date)}
                <br />
                <span className="muted small">
                  {r.items.map((i) => `${i.productName} x ${i.qty}`).join(', ')}
                  {' · '}{r.settlement === 'refund'
                    ? `Refund given (${r.refundMode})`
                    : `Adjusted ${fmtMoney(r.adjustedAmount)}${r.advanceAmount > 0 ? ` · advance ${fmtMoney(r.advanceAmount)}` : ''}`}
                </span>
              </span>
              <span className="strong">-{fmtMoney(r.total)}</span>
            </button>
          ))}
        </div>
      )}
      <BillPayments ctx={ctx} billId={sale.id} />
      {showPay && customer && (
        <PaymentModal ctx={ctx} partyType="customer" party={customer} bill={{ id: sale.id, billNo: sale.billNo, due }} onClose={() => setShowPay(false)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Sales Returns

function returnNode(state: State, ret: SalesReturn, size: ReceiptSize = 'a4'): ReactNode {
  const cfg = state.settings;
  const thermal = size !== 'a4';
  return (
    <div className={`order-doc receipt-${size}`}>
      <div className="doc-head">
        <h1>{cfg.shopName}</h1>
      </div>
      <div className="doc-title">ESTIMATE</div>
      {ret.status !== 'active' && <div className="print-status">DELETED</div>}
      <div className="doc-meta">
        <span><strong>Sales Return:</strong> {ret.returnNo}</span>
        <span><strong>Date:</strong> {fmtDate(ret.date)}</span>
      </div>
      <div style={{ marginBottom: 12 }}>
        <strong>Against Order:</strong> {ret.billNo}<br />
        <strong>Customer:</strong> {ret.customerName}
        {ret.customerPhone ? ` · ${ret.customerPhone}` : ''}
      </div>
      <table>
        <thead>
          <tr>{!thermal && <th>#</th>}<th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr>
        </thead>
        <tbody>
          {ret.items.map((it, i) => (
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
      <div className="doc-totals">
        <div className="t-row"><span>Subtotal</span><span>{fmtMoney(ret.subtotal)}</span></div>
        {ret.discountShare > 0 && (
          <div className="t-row"><span>Discount share</span><span>-{fmtMoney(ret.discountShare)}</span></div>
        )}
        <div className="t-row" style={{ fontWeight: 800, fontSize: 16 }}>
          <span>Return Total</span><span>{fmtMoney(ret.total)}</span>
        </div>
        {ret.adjustedAmount > 0 && (
          <div className="t-row"><span>Adjusted against due</span><span>{fmtMoney(ret.adjustedAmount)}</span></div>
        )}
        {ret.refundAmount > 0 && (
          <div className="t-row"><span>Refund given ({ret.refundMode})</span><span>{fmtMoney(ret.refundAmount)}</span></div>
        )}
        {ret.advanceAmount > 0 && (
          <div className="t-row"><span>Kept as advance</span><span>{fmtMoney(ret.advanceAmount)}</span></div>
        )}
        {ret.reason && <div className="t-row"><span>Reason</span><span>{ret.reason}</span></div>}
      </div>
      <div className="doc-foot">Thank you for your business!</div>
    </div>
  );
}

function SalesReturns({ ctx }: { ctx: Ctx }) {
  const { state, go } = ctx;
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const dateError = from && to && from > to ? 'From date is after To date — fix the dates.' : '';
  const returns = [...activeSalesReturns(state)]
    .sort((a, b) => b.date.localeCompare(a.date) || b.returnNo.localeCompare(a.returnNo))
    .filter((r) => !from || r.date >= from)
    .filter((r) => !to || r.date <= to)
    .filter((r) => {
      const q = search.trim().toLowerCase();
      return !q || r.customerName.toLowerCase().includes(q)
        || r.returnNo.toLowerCase().includes(q)
        || r.billNo.toLowerCase().includes(q)
        || r.customerPhone.includes(q);
    });
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Sales Returns</h1>
          <div className="sub">Items customers brought back — open the order and tap Return Items</div>
        </div>
        <button className="btn secondary" onClick={() => go('sales')}>Go to Orders</button>
      </div>
      <div className="toolbar">
        <input className="input grow" placeholder="Search customer, return no, order no or phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
      </div>
      {dateError && <div className="error-box">{dateError}</div>}
      {returns.length === 0 && !dateError && (
        <EmptyState icon="↩" title="No sales returns yet"
          sub="When a customer returns items, open their order and tap Return Items. Stock, dues and profit update automatically."
          actionLabel="Go to Orders" onAction={() => go('sales')} />
      )}
      {returns.length > 0 && (
        <div className="card" style={{ padding: '4px 16px' }}>
          {returns.slice(0, 200).map((r) => (
            <button key={r.id} className="list-row" onClick={() => go('return', r.id)}>
              <span>
                <span className="strong">{r.returnNo}</span> · {r.customerName}
                <span className="badge amber" style={{ marginLeft: 8 }}>
                  {r.settlement === 'refund' ? `Refund ${r.refundMode}` : 'Adjusted against due'}
                </span>
                <br />
                <span className="muted small">
                  {fmtDate(r.date)} · against Order {r.billNo} · {r.items.length} item{r.items.length === 1 ? '' : 's'}
                  {r.advanceAmount > 0 ? ` · ${fmtMoney(r.advanceAmount)} advance` : ''}
                </span>
              </span>
              <span className="strong">{fmtMoney(r.total)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ReturnForm({ ctx, saleId, returnId }: { ctx: Ctx; saleId?: string; returnId?: string }) {
  const { state, user, isOwner, go, setState, toast, backend, refresh } = ctx;
  const existing = returnId
    ? (state.salesReturns || []).find((r) => r.id === returnId && r.status === 'active')
    : undefined;
  const sale = state.sales.find((s) => s.id === (existing ? existing.saleId : saleId));
  const [date, setDate] = useState(existing?.date || todayStr());
  const [qtys, setQtys] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    if (existing) {
      for (const it of existing.items) init[`${it.productId}|${it.rate}`] = String(it.qty);
    }
    return init;
  });
  const [settlement, setSettlement] = useState<string>(
    existing ? (existing.settlement === 'refund' ? 'Refund now' : 'Adjust against due') : '',
  );
  const [refundMode, setRefundMode] = useState(existing?.refundMode || 'Cash');
  const [reason, setReason] = useState(existing?.reason || '');
  const [error, setError] = useState('');
  const save = useSave();
  const requestId = useRef(newRequestId());

  if (returnId && !existing) {
    return <div className="empty"><p>Sales return not found.</p><button className="btn" onClick={() => go('returns')}>Back to Sales Returns</button></div>;
  }
  if (existing && !isOwner) {
    return <div className="empty"><p>Only the shop owner can edit a sales return.</p><button className="btn" onClick={() => go('return', existing.id)}>Back to Return</button></div>;
  }
  if (!sale || sale.status !== 'active') {
    return <div className="empty"><p>Items can be returned only against an active order.</p><button className="btn" onClick={() => go('sales')}>Back to Orders</button></div>;
  }

  const lines = returnableLines(state, sale, existing?.id);
  const customerDue = sale.customerId ? partyDue(state, 'customer', sale.customerId) : 0;
  // On edit, this return's own adjustment is inside the due figure;
  // add it back so the preview shows the true position.
  const dueBeforeThisReturn = round2(customerDue + (existing?.adjustedAmount || 0));
  const chosen = lines
    .map((l) => ({ line: l, qty: num(qtys[`${l.item.productId}|${l.item.rate}`] || '') }))
    .filter((x) => x.qty > 0);
  const gross = round2(chosen.reduce((a, x) => a + x.qty * x.line.item.rate, 0));
  const factor = sale.subtotal > 0 ? sale.total / sale.subtotal : 1;
  const prevReturns = activeReturnsForSale(state, sale.id).filter((r) => r.id !== existing?.id);
  const prevGross = round2(prevReturns.reduce((a, r) => a + r.subtotal, 0));
  const prevNet = round2(prevReturns.reduce((a, r) => a + r.total, 0));
  const total = gross > 0 ? round2(round2((prevGross + gross) * factor) - prevNet) : 0;
  const discountShare = round2(gross - total);
  const effectiveSettlement = settlement
    || (dueBeforeThisReturn > 0 ? 'Adjust against due' : 'Refund now');
  const adjusted = effectiveSettlement === 'Adjust against due'
    ? round2(Math.min(total, dueBeforeThisReturn)) : 0;
  const advance = effectiveSettlement === 'Adjust against due'
    ? round2(total - adjusted) : 0;
  const refund = effectiveSettlement === 'Refund now' ? total : 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (chosen.length === 0) return setError('Enter return qty for at least one item');
    for (const x of chosen) {
      if (x.qty > x.line.remainingQty + 0.001) {
        return setError(`Only ${x.line.remainingQty} of ${x.line.item.productName} can still be returned on this order.`);
      }
    }
    setError('');
    const input = {
      date,
      items: chosen.map((x) => ({
        productId: x.line.item.productId, rate: x.line.item.rate, qty: x.qty,
      })),
      settlement: (effectiveSettlement === 'Refund now' ? 'refund' : 'adjust') as ReturnSettlement,
      refundMode,
      reason: reason.trim(),
    };
    try {
      let savedId = existing?.id || '';
      let savedNo = existing?.returnNo || '';
      await save.run(async () => {
        if (backend) {
          if (existing) {
            await backend.updateSalesReturn(existing.id, input);
          } else {
            const created = await backend.createSalesReturn(
              { saleId: sale.id, ...input }, requestId.current,
            );
            savedId = created.id;
            savedNo = created.returnNo;
          }
          await refresh();
        } else if (existing) {
          setState(updateSalesReturn(state, existing.id, input));
        } else {
          const result = addSalesReturn(state, {
            saleId: sale.id, ...input, createdBy: user.name,
          });
          setState(result.state);
          savedId = result.salesReturn.id;
          savedNo = result.salesReturn.returnNo;
        }
      });
      toast(existing
        ? `Sales return ${savedNo} updated — stock and numbers corrected`
        : `Sales return ${savedNo} saved — stock added back`);
      go('return', savedId);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <div>
      <button className="back-link" onClick={() => go(existing ? 'return' : 'sale', existing ? existing.id : sale.id)}>
        ← {existing ? `Sales Return ${existing.returnNo}` : `Order ${sale.billNo}`}
      </button>
      <div className="page-head">
        <div>
          <h1>{existing ? `Edit Sales Return ${existing.returnNo}` : 'Return Items'}</h1>
          <div className="sub">
            Against Order {sale.billNo} · {sale.customerName}
            {sale.customerPhone ? ` · ${sale.customerPhone}` : ''} · order total {fmtMoney(sale.total)}
            {dueBeforeThisReturn > 0 ? ` · customer due ${fmtMoney(dueBeforeThisReturn)}` : ' · no due pending'}
          </div>
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      <form onSubmit={submit} data-enter-scope>
        <div className="card">
          <h2>Items being returned</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Rate is locked to the billed rate. Enter how many are coming back — stock is added back automatically.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th><th className="num">Sold</th>
                  <th className="num hide-mobile">Already returned</th><th className="num">Rate</th>
                  <th className="num">Return qty</th><th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const key = `${l.item.productId}|${l.item.rate}`;
                  const qty = num(qtys[key] || '');
                  return (
                    <tr key={key}>
                      <td>{l.item.productName}</td>
                      <td className="num">{l.soldQty}</td>
                      <td className="num hide-mobile">{l.returnedQty}</td>
                      <td className="num">{fmtMoney(l.item.rate)}</td>
                      <td className="num">
                        <input
                          className="input return-qty-input" type="text" inputMode="decimal"
                          aria-label={`Return qty for ${l.item.productName}`}
                          placeholder="0" value={qtys[key] || ''}
                          disabled={l.remainingQty <= 0}
                          onChange={(e) => setQtys((q) => ({ ...q, [key]: e.target.value }))}
                        />
                        <div className="muted small">max {l.remainingQty}</div>
                      </td>
                      <td className="num">{qty > 0 ? fmtMoney(round2(qty * l.item.rate)) : '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h2>Settlement</h2>
          <div className="form-grid">
            <DateField label="Return date" value={date} onChange={setDate} />
            <Field label="Reason" hint="optional">
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. damaged, wrong item, customer changed mind" />
            </Field>
            <Field label="How is the return settled?" span2>
              <Segmented
                options={['Adjust against due', 'Refund now']}
                value={effectiveSettlement}
                onChange={setSettlement}
                ariaLabel="Return settlement"
              />
            </Field>
            {effectiveSettlement === 'Refund now' && (
              <Field label="Refund given by" span2>
                <Segmented
                  options={['Cash', 'UPI', 'Card', 'Bank Transfer']}
                  value={refundMode}
                  onChange={setRefundMode}
                  ariaLabel="Refund mode"
                />
              </Field>
            )}
          </div>
          <div className="totals" style={{ marginTop: 12 }}>
            <div className="t-row"><span>Return subtotal</span><span>{fmtMoney(gross)}</span></div>
            {discountShare > 0 && (
              <div className="t-row"><span>Less: discount share</span><span>-{fmtMoney(discountShare)}</span></div>
            )}
            <div className="t-row grand"><span>Return total</span><span>{fmtMoney(total)}</span></div>
            {adjusted > 0 && (
              <div className="t-row"><span>Adjusted against due</span><span>{fmtMoney(adjusted)}</span></div>
            )}
            {advance > 0 && (
              <div className="t-row"><span>Kept as customer advance</span><span>{fmtMoney(advance)}</span></div>
            )}
            {refund > 0 && (
              <div className="t-row"><span>Refund to give ({refundMode})</span><span className="strong">{fmtMoney(refund)}</span></div>
            )}
            {effectiveSettlement === 'Refund now' && dueBeforeThisReturn > 0 && (
              <div className="info-box">
                Customer still owes {fmtMoney(dueBeforeThisReturn)} — refunding now leaves that due as it is.
              </div>
            )}
          </div>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <SaveButton phase={save.phase} label={existing ? 'Save Return Changes' : 'Save Sales Return'} />
            <button className="btn secondary" type="button" disabled={save.busy}
              onClick={() => go(existing ? 'return' : 'sale', existing ? existing.id : sale.id)}>
              Cancel
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function ReturnDetail({ ctx, id }: { ctx: Ctx; id: string }) {
  const { state, isOwner, go, setState, toast, printDoc, confirm, backend, refresh } = ctx;
  const [error, setError] = useState('');
  const [receiptSize, setReceiptSize] = useState<ReceiptSize>(state.settings.receiptSize || 'a4');
  const ret = (state.salesReturns || []).find((r) => r.id === id);
  if (!ret) {
    return <div className="empty"><p>Sales return not found.</p><button className="btn" onClick={() => go('returns')}>Back to Sales Returns</button></div>;
  }
  const shareText = returnShareText(state, ret);
  const waLink = whatsappLink(ret.customerPhone, shareText);
  const doDelete = async () => {
    const ok = await confirm({
      title: `Delete sales return ${ret.returnNo}?`,
      message: 'Stock added back by this return will be removed again, and dues, advance, refund and profit will reverse. The return number will not be reused.',
      confirmLabel: 'Delete Return',
      danger: true,
    });
    if (!ok) return;
    setError('');
    try {
      if (backend) {
        await backend.deleteSalesReturn(ret.id);
        await refresh();
      } else {
        setState(deleteSalesReturn(state, ret.id));
      }
      toast('Sales return deleted — everything reversed');
      go('returns');
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    }
  };
  return (
    <div>
      <button className="back-link" onClick={() => go('returns')}>← Sales Returns</button>
      <div className="page-head">
        <div>
          <h1>Sales Return {ret.returnNo}
            {ret.status === 'deleted' && <span className="badge red" style={{ marginLeft: 8 }}>DELETED</span>}
            {ret.editedAt && <span className="badge amber" style={{ marginLeft: 8 }}>Edited</span>}
          </h1>
          <div className="sub">
            {fmtDate(ret.date)} · {ret.customerName}
            {ret.customerPhone ? ` · ${ret.customerPhone}` : ''} · against{' '}
            <button className="link-btn" onClick={() => go('sale', ret.saleId)}>Order {ret.billNo}</button>
            {' '}· by {ret.createdBy}
          </div>
        </div>
        <div className="btn-row">
          {waLink && ret.status === 'active' && (
            <a className="btn whatsapp-btn" href={waLink} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          )}
          <button className="btn secondary" onClick={async () => {
            if (await copyText(shareText)) toast('Return text copied — paste it anywhere');
            else toast('Could not copy return text', 'error');
          }}>Copy Return Text</button>
          <span className="print-group">
            <select className="input print-size" value={receiptSize} aria-label="Print size"
              onChange={(e) => setReceiptSize(e.target.value as ReceiptSize)}>
              <option value="a4">A4 Return</option>
              <option value="80mm">80mm Receipt</option>
              <option value="58mm">58mm Receipt</option>
            </select>
            <button className="btn secondary" onClick={() => printDoc(returnNode(state, ret, receiptSize))}>Print</button>
          </span>
          {isOwner && ret.status === 'active' && (
            <button className="btn secondary" onClick={() => go('return-edit', ret.id)}>Edit Return</button>
          )}
          {isOwner && ret.status === 'active' && (
            <button className="btn danger" onClick={doDelete}>Delete Return</button>
          )}
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th><th className="num">Qty returned</th>
                <th className="num">Rate</th><th className="num">Amount</th>
                {isOwner && <th className="num hide-mobile">Avg cost</th>}
              </tr>
            </thead>
            <tbody>
              {ret.items.map((it, i) => (
                <tr key={i} className="clickable" onClick={() => go('product', it.productId)}>
                  <td>{it.productName}</td>
                  <td className="num">{it.qty}</td>
                  <td className="num">{fmtMoney(it.rate)}</td>
                  <td className="num">{fmtMoney(it.amount)}</td>
                  {isOwner && <td className="num hide-mobile">{fmtMoney(it.avgCost)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="totals" style={{ marginTop: 12 }}>
          <div className="t-row"><span>Subtotal</span><span>{fmtMoney(ret.subtotal)}</span></div>
          {ret.discountShare > 0 && (
            <div className="t-row"><span>Less: discount share</span><span>-{fmtMoney(ret.discountShare)}</span></div>
          )}
          <div className="t-row grand"><span>Return Total</span><span>{fmtMoney(ret.total)}</span></div>
          {ret.adjustedAmount > 0 && (
            <div className="t-row"><span>Adjusted against due</span><span>{fmtMoney(ret.adjustedAmount)}</span></div>
          )}
          {ret.refundAmount > 0 && (
            <div className="t-row"><span>Refund given ({ret.refundMode})</span><span>{fmtMoney(ret.refundAmount)}</span></div>
          )}
          {ret.advanceAmount > 0 && (
            <div className="t-row"><span>Kept as customer advance</span><span>{fmtMoney(ret.advanceAmount)}</span></div>
          )}
          {ret.reason && <div className="t-row"><span>Reason</span><span>{ret.reason}</span></div>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Expenses

function ExpenseFormModal({ ctx, expenseId, onClose }: { ctx: Ctx; expenseId?: string; onClose: () => void }) {
  const requestId = useRef(newRequestId());
  const { state, user, setState, toast, backend, refresh } = ctx;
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
      await save.run(async () => {
        if (backend) {
          const input = { date, category: finalCategory, amount: num(amount), paymentMode, note: note.trim() };
          if (existing) await backend.updateExpense(existing.id, input);
          else await backend.addExpense(input, requestId.current);
          await refresh();
        } else if (existing) {
          setState(updateExpense(state, existing.id, { date, category: finalCategory, amount: num(amount), paymentMode, note: note.trim() }));
        } else {
          setState(addExpense(state, { date, category: finalCategory, amount: num(amount), paymentMode, note: note.trim(), createdBy: user.name }));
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
  const { state, isOwner, setState, toast, confirm, backend, refresh } = ctx;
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
    try {
      if (backend) {
        await backend.deleteExpense(id);
        await refresh();
      } else {
        setState(deleteExpense(state, id));
      }
      toast('Expense deleted');
    } catch (err) {
      toast(plainError(err), 'error');
    }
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
          {expenses.slice(0, 100).map((e) => (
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

function PartyFormModal({
  ctx, type, party, onClose,
}: {
  ctx: Ctx;
  type: 'supplier' | 'customer';
  party?: Party;
  onClose: () => void;
}) {
  const { state, setState, toast, backend, refresh } = ctx;
  const [name, setName] = useState(party && party.name !== party.phone ? party.name : '');
  const [phone, setPhone] = useState(party?.phone || '');
  const [address, setAddress] = useState(party?.address || '');
  const [error, setError] = useState('');
  const save = useSave();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await save.run(async () => {
        if (backend) {
          if (party) await backend.updateParty(type, party.id, { name, phone: phone.trim(), address: address.trim() });
          else await backend.addParty(type, { name, phone: phone.trim(), address: address.trim() });
          await refresh();
        } else if (party) {
          setState(updateParty(state, type, party.id, { name, phone: phone.trim(), address: address.trim() }));
        } else {
          setState(addParty(state, type, { name, phone: phone.trim(), address: address.trim() }));
        }
      });
      toast(party
        ? `${type === 'supplier' ? 'Supplier' : 'Customer'} updated`
        : type === 'supplier' ? `Supplier added · ${name.trim() || phone.trim()}` : `Customer added · ${name.trim() || phone.trim()}`);
      onClose();
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

  return (
    <Modal title={party ? `Edit ${type === 'supplier' ? 'Supplier' : 'Customer'}` : type === 'supplier' ? 'Add Supplier' : 'Add Customer'} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="error-box">{error}</div>}
        <Field label="Mobile number" hint="required — identified by this number">
          <input className="input input-lg" type="tel" inputMode="numeric" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile number" required autoFocus />
        </Field>
        <Field label="Name" hint="optional">
          <input className="input input-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder={type === 'supplier' ? 'e.g. Patel Building Materials' : 'e.g. Ramesh Contractor'} />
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
        <input className="input grow" placeholder={`Search by mobile number or name…`} value={search} onChange={(e) => setSearch(e.target.value)} />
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
          {summaries.slice(0, 100).map((s) => (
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
                <span className="muted small">
                  {s.due > 0 ? 'due' : 'all clear'}
                  {type === 'customer' && s.advance > 0 ? ` · advance ${fmtMoney(s.advance)}` : ''}
                </span>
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
  const { state, isOwner, go, setState, toast, confirm, backend, refresh } = ctx;
  const [showPay, setShowPay] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [editingPayment, setEditingPayment] = useState<State['payments'][number] | null>(null);
  const [error, setError] = useState('');
  const save = useSave();
  const party = (type === 'supplier' ? state.suppliers : state.customers).find((p) => p.id === id);
  if (!party) {
    return <div className="empty"><p>Not found.</p><button className="btn" onClick={() => go(type === 'supplier' ? 'suppliers' : 'customers')}>Back</button></div>;
  }
  const summary = partySummaries(state, type).find((s) => s.party.id === party.id);
  const bills: (Purchase | Sale)[] = (
    type === 'supplier'
      ? state.purchases.filter((p) => p.supplierId === party.id && p.status !== 'deleted')
      : state.sales.filter((s) => s.customerId === party.id && s.status !== 'deleted')
  ).sort((a, b) => b.date.localeCompare(a.date));
  const doDeleteParty = async () => {
    const ok = await confirm({
      title: `Delete ${type} ${party.name}?`,
      message: 'Delete works only if there are no bills, estimates or payments in history. Otherwise keep the record.',
      confirmLabel: `Delete ${type === 'supplier' ? 'Supplier' : 'Customer'}`,
      danger: true,
    });
    if (!ok) return;
    setError('');
    try {
      await save.run(async () => {
        if (backend) { await backend.deleteParty(type, party.id); await refresh(); }
        else setState(deleteParty(state, type, party.id));
      });
      toast(`${type === 'supplier' ? 'Supplier' : 'Customer'} deleted`);
      go(type === 'supplier' ? 'suppliers' : 'customers');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };
  const doDeletePayment = async (payment: State['payments'][number]) => {
    const ok = await confirm({
      title: `Delete payment of ${fmtMoney(payment.amount)}?`,
      message: 'The due amount will increase again.',
      confirmLabel: 'Delete Payment',
      danger: true,
    });
    if (!ok) return;
    try {
      await save.run(async () => {
        if (backend) { await backend.deletePayment(payment.id); await refresh(); }
        else setState(deletePayment(state, payment.id));
      });
      toast('Payment deleted — due updated');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };
  const payments = state.payments
    .filter((p) => p.partyType === type && p.partyId === party.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  const customerReturns = type === 'customer'
    ? activeSalesReturns(state).filter((r) => r.customerId === party.id)
      .sort((a, b) => b.date.localeCompare(a.date) || b.returnNo.localeCompare(a.returnNo))
    : [];
  const advance = type === 'customer' ? customerAdvance(state, party.id) : 0;
  const doApplyAdvance = async () => {
    if (!summary) return;
    const amount = round2(Math.min(advance, summary.due));
    const ok = await confirm({
      title: `Use advance of ${fmtMoney(amount)}?`,
      message: `${party.name} has ${fmtMoney(advance)} advance from sales returns and ${fmtMoney(summary.due)} due. Use ${fmtMoney(amount)} of the advance against the oldest dues?`,
      confirmLabel: 'Use Advance',
    });
    if (!ok) return;
    setError('');
    try {
      await save.run(async () => {
        if (backend) {
          await backend.applyCustomerAdvance(party.id, amount, todayStr(), newRequestId());
          await refresh();
        } else {
          setState(applyCustomerAdvance(state, party.id, amount, todayStr()));
        }
      });
      toast(`Advance used · ${party.name} due updated`);
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(err.message);
    }
  };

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
          {type === 'customer' && advance > 0 && summary && summary.due > 0 && (
            <button className="btn secondary" onClick={doApplyAdvance} disabled={save.busy}>
              Use Advance {fmtMoney(round2(Math.min(advance, summary.due)))}
            </button>
          )}
          {isOwner && <button className="btn secondary" onClick={() => setShowEdit(true)}>Edit</button>}
          {isOwner && <button className="btn danger" onClick={doDeleteParty} disabled={save.busy}>Delete</button>}
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}

      <div className="stat-grid" style={{ gridTemplateColumns: `repeat(${type === 'customer' ? 4 : 3}, 1fr)` }}>
        <div className="stat">
          <div className="label">{type === 'supplier' ? 'Total Purchased' : 'Total Sold (net of returns)'}</div>
          <div className="value">{fmtMoney(summary?.totalBilled || 0)}</div>
          {type === 'customer' && (summary?.returnsTotal || 0) > 0 && (
            <div className="note">Returns {fmtMoney(summary?.returnsTotal || 0)}</div>
          )}
        </div>
        <div className="stat">
          <div className="label">{type === 'supplier' ? 'Total Paid' : 'Total Received'}</div>
          <div className="value">{fmtMoney(summary?.totalPaid || 0)}</div>
        </div>
        <div className="stat">
          <div className="label">Balance Due</div>
          <div className={`value ${(summary?.due || 0) > 0 ? 'neg' : 'pos'}`}>{fmtMoney(summary?.due || 0)}</div>
        </div>
        {type === 'customer' && (
          <div className="stat">
            <div className="label">Advance Balance</div>
            <div className={`value ${advance > 0 ? 'pos' : ''}`}>{fmtMoney(advance)}</div>
            <div className="note">From sales returns, to adjust or refund</div>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Orders</h2>
        {bills.length === 0 && <p className="muted">No bills yet.</p>}
        {bills.slice(0, 100).map((b) => {
          const due = billDue(state, b);
          return (
            <button key={b.id} className="list-row" onClick={() => go(type === 'supplier' ? 'purchase' : 'sale', b.id)}>
              <span>
                <span className="strong">Order {b.billNo}</span>
                {b.status === 'void' && <span className="badge red" style={{ marginLeft: 8 }}>VOID</span>}
                {b.editedAt && <span className="badge amber" style={{ marginLeft: 8 }}>Edited</span>}
                <br />
                <span className="muted small">{fmtDate(b.date)}</span>{' '}
                <DueBadge total={b.total} due={due} status={b.status} />
              </span>
              <span className="strong">{fmtMoney(b.total)}</span>
            </button>
          );
        })}
      </div>

      {type === 'customer' && customerReturns.length > 0 && (
        <div className="card">
          <h2>Sales Returns</h2>
          {customerReturns.slice(0, 100).map((r) => (
            <button key={r.id} className="list-row" onClick={() => go('return', r.id)}>
              <span>
                <span className="strong">{r.returnNo}</span> · against Order {r.billNo}
                <br />
                <span className="muted small">
                  {fmtDate(r.date)} · {r.settlement === 'refund'
                    ? `Refund given (${r.refundMode})`
                    : `Adjusted ${fmtMoney(r.adjustedAmount)}${r.advanceAmount > 0 ? ` · advance ${fmtMoney(r.advanceAmount)}` : ''}`}
                </span>
              </span>
              <span className="strong">-{fmtMoney(r.total)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="card">
        <h2>Payments</h2>
        {payments.length === 0 && <p className="muted">No separate payments recorded yet (amounts paid at bill time are included above).</p>}
        {payments.map((p) => (
          <div key={p.id} className="list-row">
            <span>{fmtDate(p.date)} · {p.mode} · for bill {p.billNo}{p.note ? ` · ${p.note}` : ''}</span>
            <span className="row-actions">
              <span className="strong">{fmtMoney(p.amount)}</span>
              {isOwner && p.mode !== 'Sales Return' && p.mode !== 'Customer Advance' && (
                <>
                  <button className="btn secondary small" onClick={() => setEditingPayment(p)}>Edit</button>
                  <button className="btn danger small" onClick={() => doDeletePayment(p)} disabled={save.busy}>Delete</button>
                </>
              )}
            </span>
          </div>
        ))}
      </div>

      {showPay && <PaymentModal ctx={ctx} partyType={type} party={party} onClose={() => setShowPay(false)} />}
      {showEdit && <PartyFormModal ctx={ctx} type={type} party={party} onClose={() => setShowEdit(false)} />}
      {editingPayment && <PaymentEditModal ctx={ctx} payment={editingPayment} onClose={() => setEditingPayment(null)} />}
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

  const rangeError = !range.from || !range.to
    ? 'Choose both From and To dates.'
    : range.from > range.to ? 'From date is after To date — fix the dates.' : '';
  const lastRates = useMemo(() => lastPurchaseRates(state), [state]);
  const pl = useMemo(() => profitLoss(state, range.from, range.to), [state, range]);
  const isProfit = pl.netProfit >= 0;
  const margin = pl.salesTotal > 0 ? Math.round((pl.grossProfit / pl.salesTotal) * 100) : 0;
  const closing = useMemo(() => dayClosing(state, today), [state, today]);
  const [chartSel, setChartSel] = useState<string | null>(null);
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const date = daysAgoStr(6 - i);
    const total = state.sales
      .filter((x) => x.status === 'active' && x.date === date)
      .reduce((a, x) => a + x.total, 0)
      - activeSalesReturns(state)
        .filter((r) => r.date === date)
        .reduce((a, r) => a + r.total, 0);
    const label = new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' });
    return { date, total: round2(total), label, isToday: i === 6 };
  });
  const maxBar = Math.max(...last7.map((d) => d.total), 1);
  const selDay = last7.find((d) => d.date === chartSel) || last7[6];

  const exportCsv = (kind: 'sales' | 'returns' | 'purchases' | 'expenses' | 'stock') => {
    if (rangeError) return;
    if (kind === 'sales') {
      const rows: (string | number)[][] = [['Order No', 'Date', 'Customer', 'Phone', 'Items', 'Subtotal', 'Discount', 'Total', 'Returns', 'Net Total', 'Paid', 'Due', 'Mode', 'Status']];
      for (const s of state.sales.filter((x) => x.status !== 'deleted' && x.date >= range.from && x.date <= range.to)) {
        const returned = round2(activeReturnsForSale(state, s.id).reduce((a, r) => a + r.total, 0));
        rows.push([s.billNo, s.date, s.customerName, s.customerPhone, s.items.map((i) => `${i.productName} x${i.qty}`).join('; '), s.subtotal, s.discount, s.total, returned, round2(s.total - returned), round2(s.total - billDue(state, s)), billDue(state, s), s.paymentMode, s.status]);
      }
      download(`orders-${range.from}-to-${range.to}.csv`, toCsv(rows));
    } else if (kind === 'returns') {
      const rows: (string | number)[][] = [['Return No', 'Date', 'Against Order', 'Customer', 'Phone', 'Items', 'Subtotal', 'Discount Share', 'Return Total', 'Adjusted Against Due', 'Refund', 'Refund Mode', 'Advance', 'Reason']];
      for (const r of activeSalesReturns(state).filter((x) => x.date >= range.from && x.date <= range.to)) {
        rows.push([r.returnNo, r.date, r.billNo, r.customerName, r.customerPhone, r.items.map((i) => `${i.productName} x${i.qty} @${i.rate}`).join('; '), r.subtotal, r.discountShare, r.total, r.adjustedAmount, r.refundAmount, r.refundMode, r.advanceAmount, r.reason]);
      }
      download(`sales-returns-${range.from}-to-${range.to}.csv`, toCsv(rows));
    } else if (kind === 'purchases') {
      const rows: (string | number)[][] = [['Supplier', 'Date', 'Bill No', 'Items', 'Subtotal', 'Discount', 'Total', 'Paid', 'Due', 'Mode', 'Status']];
      for (const p of state.purchases.filter((x) => x.status !== 'deleted' && x.date >= range.from && x.date <= range.to)) {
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
        rows.push([p.name, p.code, p.category, p.brand, p.unit, p.stock, p.sellingPrice, p.avgCost, lastRates.get(p.id) ?? '', round2(p.stock * p.avgCost)]);
      }
      download(`stock-${today}.csv`, toCsv(rows));
    }
  };

  const reportNode = (
    <div className="order-doc receipt-a4">
      <div className="doc-head">
        <h1>{state.settings.shopName}</h1>
        <div>Profit &amp; Loss Report · {fmtDate(range.from)} to {fmtDate(range.to)}</div>
      </div>
      <table>
        <tbody>
          <tr><td>Gross Sales ({pl.salesCount} orders)</td><td className="num">{fmtMoney(pl.grossSales)}</td></tr>
          <tr><td>Less: Sales Returns ({pl.salesReturnsCount})</td><td className="num">-{fmtMoney(pl.salesReturns)}</td></tr>
          <tr><td><strong>Net Sales</strong></td><td className="num"><strong>{fmtMoney(pl.salesTotal)}</strong></td></tr>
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
          <div className="label">Net Sales</div>
          <div className="value">{fmtMoney(pl.salesTotal)}</div>
          <div className="note">
            Gross {fmtMoney(pl.grossSales)} ({pl.salesCount} orders)
            {pl.salesReturns > 0 ? ` · less returns ${fmtMoney(pl.salesReturns)} (${pl.salesReturnsCount})` : ''}
          </div>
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
            <div key={`${p.name}-${p.qty}`} className="list-row">
              <span>
                <span className="strong">{p.name || DASH}</span>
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
          <div><span className="k">Net Sales ({closing.billsCount} orders)</span><span className="v">{fmtMoney(closing.salesTotal)}</span></div>
          {closing.returnsTotal > 0 && (
            <div><span className="k">Sales Returns ({closing.returnsCount})</span><span className="v">-{fmtMoney(closing.returnsTotal)}</span></div>
          )}
          <div><span className="k">Collection</span><span className="v">{fmtMoney(closing.collectionTotal)}</span></div>
          {closing.refundsTotal > 0 && (
            <div><span className="k">Refunds Given</span><span className="v">-{fmtMoney(closing.refundsTotal)}</span></div>
          )}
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
          {['Cash', 'UPI', 'Card', 'Bank Transfer']
            .filter((mode) => (closing.refundsByMode[mode] || 0) > 0)
            .map((mode) => (
              <span key={`refund-${mode}`} className="collection-chip">
                Refund {mode} <strong>-{fmtMoney(closing.refundsByMode[mode])}</strong>
              </span>
            ))}
          {closing.duesCreated > 0 && (
            <span className="collection-chip">New dues today <strong>{fmtMoney(closing.duesCreated)}</strong></span>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Download (CSV / Excel)</h2>
        <p className="muted small">Orders, purchases and expenses download for the selected period. Stock downloads current stock.</p>
        <div className="btn-row">
          <button className="btn secondary" onClick={() => exportCsv('sales')}>Orders CSV</button>
          <button className="btn secondary" onClick={() => exportCsv('returns')}>Sales Returns CSV</button>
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
  const { state, user, setState, toast, backend, refresh } = ctx;
  const [resetFor, setResetFor] = useState<User | null>(null);
  const [renameFor, setRenameFor] = useState<User | null>(null);
  const [renameName, setRenameName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const save = useSave();

  const toggleActive = async (u: User) => {
    if (u.id === user.id) return; // owner can never switch self off
    if (u.active) {
      const ok = await ctx.confirm({
        title: `Switch OFF login for ${u.name}?`,
        message: `${u.name} will not be able to login anywhere — in the shop or outside. If they are logged in now, their access stops. You can switch it back ON anytime.`,
        confirmLabel: 'Switch Login OFF',
        danger: true,
      });
      if (!ok) return;
    }
    try {
      if (backend) {
        await backend.manageEmployee({
          action: 'set_active', userId: u.id, active: !u.active,
        });
        await refresh();
      } else {
        const next = clone(state);
        const target = next.users.find((x) => x.id === u.id);
        if (target) target.active = !target.active;
        setState(next);
      }
      toast(!u.active ? `${u.name} activated` : `${u.name} deactivated`);
    } catch (err) {
      toast(plainError(err), 'error');
    }
  };

  const doRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameFor || !renameName.trim()) return setError('Enter a name');
    const target = renameFor;
    try {
      await save.run(async () => {
        if (backend) {
          await backend.renameUser(target.id, renameName.trim());
          await refresh();
        } else {
          setState(renameUser(state, target.id, renameName.trim()));
        }
      });
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(plainError(err));
      return;
    }
    setRenameFor(null);
    setRenameName('');
    setError('');
    toast('Name updated');
  };

  const doReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetFor) return;
    if (newPassword.length < 6) return setError('Password must be at least 6 characters');
    const targetName = resetFor.name;
    try {
      await save.run(async () => {
        if (backend) {
          if (resetFor.id === user.id) {
            await backend.changeOwnPassword(newPassword);
          } else {
            await backend.manageEmployee({
              action: 'reset_password', userId: resetFor.id, password: newPassword,
            });
          }
          await refresh();
        } else {
          const next = clone(state);
          const target = next.users.find((x) => x.id === resetFor.id);
          if (target) target.passwordHash = hashPassword(newPassword);
          setState(next);
        }
      });
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(plainError(err));
      return;
    }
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
          <div className="sub">
            Login is password only — the owner password opens the owner side, the employee
            password opens the employee side. The two passwords must be different.
            Employee can see purchase rates, but not average cost, profit, reports or settings.
          </div>
        </div>
      </div>
      <div className="card" style={{ padding: '4px 16px' }}>
        {state.users.map((u) => (
          <div key={u.id} className="list-row">
            <span>
              <span className="strong">{u.name}</span>{' '}
              <span className={`badge ${u.role === 'owner' ? 'green' : 'grey'}`}>{u.role}</span>{' '}
              {!u.active && <span className="badge red">login off</span>}
              <br />
              <span className="muted small">
                {u.role === 'owner' ? 'Owner password' : 'Employee password'}
                {u.role === 'employee' && (
                  <> · Login: <strong className={u.active ? 'pos' : 'neg'}>{u.active ? 'On' : 'Off'}</strong></>
                )}
              </span>
            </span>
            <span style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
              <button className="btn secondary small" onClick={() => { setRenameFor(u); setRenameName(u.name); setError(''); }}>
                Edit Name
              </button>
              <button className="btn secondary small" onClick={() => { setResetFor(u); setError(''); }}>
                {u.role === 'owner' ? 'Change Owner Password' : 'Change Employee Password'}
              </button>
              {u.role === 'employee' && (
                <button
                  type="button"
                  className={`login-toggle${u.active ? ' on' : ''}`}
                  role="switch" aria-checked={u.active}
                  aria-label={`Login ${u.active ? 'on' : 'off'} for ${u.name}`}
                  onClick={() => toggleActive(u)}
                >
                  <span className="login-toggle-track"><span className="login-toggle-thumb" /></span>
                  <span className="login-toggle-label">{u.active ? 'Login ON' : 'Login OFF'}</span>
                </button>
              )}
            </span>
          </div>
        ))}
      </div>

      {!state.users.some((u) => u.role === 'employee') && (
        <div className="card">
          <p className="muted">
            Employee login is not created yet. It is created once during setup
            (see supabase/SETUP.md) — after that, the employee password can be
            changed and switched on/off from here.
          </p>
        </div>
      )}

      {renameFor && (
        <Modal title={`Edit name — ${renameFor.name}`} onClose={() => setRenameFor(null)}>
          <form onSubmit={doRename}>
            {error && <div className="error-box">{error}</div>}
            <Field label="Display name">
              <input className="input input-lg" value={renameName} onChange={(e) => setRenameName(e.target.value)} required autoFocus />
            </Field>
            <div className="btn-row">
              <SaveButton phase={save.phase} label="Save Name" />
              <button className="btn secondary" type="button" onClick={() => setRenameFor(null)} disabled={save.busy}>Cancel</button>
            </div>
          </form>
        </Modal>
      )}

      {resetFor && (
        <Modal title={resetFor.role === 'owner' ? 'Change owner password' : 'Change employee password'} onClose={() => setResetFor(null)}>
          <form onSubmit={doReset}>
            {error && <div className="error-box">{error}</div>}
            <Field
              label={resetFor.role === 'owner' ? 'New owner password' : 'New employee password'}
              hint={resetFor.role === 'owner'
                ? 'at least 6 characters · must be different from the employee password'
                : 'at least 6 characters · must be different from the owner password'}
            >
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
  const { state, setState, toast, go, confirm, backend, refresh } = ctx;
  const [shopName, setShopName] = useState(state.settings.shopName);
  const [phone, setPhone] = useState(state.settings.phone);
  const [address, setAddress] = useState(state.settings.address);
  const [gstin, setGstin] = useState(state.settings.gstin);
  const [orderPrefix, setOrderPrefix] = useState(state.settings.invoicePrefix);
  const [defaultLowStock, setDefaultLowStock] = useState(String(state.settings.defaultLowStock));
  const [receiptSize, setReceiptSize] = useState<ReceiptSize>(state.settings.receiptSize || 'a4');
  const [error, setError] = useState('');
  const [dangerText, setDangerText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const save = useSave();

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) return setError('Shop name is required');
    if (phone.trim() && !normalizePartyPhone(phone)) return setError('Shop phone must be a valid 10-digit mobile number, or leave it blank');
    if (gstin.trim() && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin.trim().toUpperCase())) return setError('GSTIN format looks wrong — check it or leave it blank');
    if (orderPrefix.trim().length > 12) return setError('Order prefix is too long — keep it short, like ORD-');
    if (!isValidNumberText(defaultLowStock) || num(defaultLowStock) < 0) return setError('Low stock alert qty cannot be negative');
    setError('');
    try {
      await save.run(async () => {
        const patch = {
          shopName: shopName.trim(),
          phone: phone.trim(),
          address: address.trim(),
          gstin: gstin.trim().toUpperCase(),
          invoicePrefix: orderPrefix.trim() || 'ORD-',
          defaultLowStock: num(defaultLowStock),
          receiptSize,
        };
        if (backend) {
          await backend.updateSettings(patch);
          await refresh();
        } else {
          const next = clone(state);
          next.settings = { ...next.settings, ...patch };
          setState(next);
        }
      });
      toast('Settings saved');
    } catch (err) {
      if (err instanceof Error && err.message !== '__busy__') setError(plainError(err));
    }
  };

  const exportBackup = async () => {
    try {
      // Backend: always export the latest server data, not a stale screen.
      const source = backend ? await refresh() : state;
      const next = clone(source);
      next.settings.lastBackupAt = todayStr();
      next.settings.backupNudgeDismissedUntil = null;
      download(`hardware-store-backup-${todayStr()}.json`, JSON.stringify(next, null, 2), 'application/json');
      if (backend) {
        await backend.updateSettings({
          lastBackupAt: todayStr(), backupNudgeDismissedUntil: null,
        });
        await refresh();
      } else {
        setState(next);
      }
      toast('Backup downloaded — keep this file safe');
    } catch (err) {
      toast(plainError(err), 'error');
    }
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
          try {
            if (backend) {
              if (dangerText.trim() !== 'RESTORE BACKUP') {
                setError('Type RESTORE BACKUP in the confirm box below, then choose the backup file again.');
                return;
              }
              await backend.importBackup(normalizeState(parsed), 'RESTORE BACKUP');
              await refresh();
            } else {
              setState(normalizeState(parsed));
            }
            setDangerText(''); toast('Backup restored');
            go('dashboard');
          } catch (err) {
            setError(plainError(err));
          }
        })();
      } catch {
        setError('Could not read this backup file.');
      }
    };
    reader.readAsText(file);
  };


  const clearAll = async () => {
    if (backend && dangerText.trim() !== 'CLEAR ALL DATA') {
      setError('Type CLEAR ALL DATA in the confirm box below first.');
      return;
    }
    const ok = await confirm({
      title: 'Clear ALL data and start fresh?',
      message: 'Products, purchases, orders and expenses will be deleted. Logins and shop settings stay. Download a backup first if needed.',
      confirmLabel: 'Clear All Data',
      danger: true,
    });
    if (!ok) return;
    try {
      if (backend) {
        await backend.clearAllData('CLEAR ALL DATA');
        await refresh();
      } else {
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
      }
      setDangerText(''); toast('All data cleared — ready for real use');
      go('dashboard');
    } catch (err) {
      setError(plainError(err));
    }
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="sub">Shop details and order settings</div>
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
            <Field label="Order prefix" hint="order numbers like ORD-0001">
              <input className="input" value={orderPrefix} onChange={(e) => setOrderPrefix(e.target.value)} />
            </Field>
            <Field label="Low stock alert qty" helper="Every product warns at this stock or below">
              <input className="input" type="number" min="0" step="any" inputMode="decimal" value={defaultLowStock} onChange={(e) => setDefaultLowStock(e.target.value)} />
            </Field>
            <Field label="Bill print size" helper="A4 order or thermal receipt">
              <Segmented
                options={['A4 Order', '80mm Receipt', '58mm Receipt']}
                value={receiptSize === 'a4' ? 'A4 Order' : receiptSize === '80mm' ? '80mm Receipt' : '58mm Receipt'}
                onChange={(v) => setReceiptSize(v === 'A4 Order' ? 'a4' : v === '80mm Receipt' ? '80mm' : '58mm')}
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
          {backend
            ? 'Shop data is saved securely on the server and shared on all devices. Still download a backup regularly — it is your copy if anything goes wrong.'
            : 'Data is saved on this device/browser. Download a backup regularly, and before changing phone or computer.'}
        </p>
        <p className="small">
          <strong>Last backup:</strong>{' '}
          {state.settings.lastBackupAt ? fmtDate(state.settings.lastBackupAt) : 'Never — download one now to be safe.'}
        </p>
        <div className="btn-row">
          <button className="btn secondary" onClick={exportBackup}>Download Backup (JSON)</button>
          <button className="btn secondary" onClick={() => {
            if (backend && dangerText.trim() !== 'RESTORE BACKUP') {
              setError('Type RESTORE BACKUP in the confirm box below first, then choose the backup file.');
              return;
            }
            fileRef.current?.click();
          }}>Restore Backup</button>
          <input
            ref={fileRef} type="file" accept="application/json" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importBackup(f); e.target.value = ''; }}
          />
        </div>
      </div>

      <div className="card">
        <h2>Fresh Start</h2>
        {backend && (
          <>
            <p className="muted small">
              Restoring a backup or clearing data affects the whole shop on every
              device. Type <strong>RESTORE BACKUP</strong> or <strong>CLEAR ALL DATA</strong> to confirm.
              Logins and shop settings stay.
            </p>
            <Field label="Type to confirm dangerous actions">
              <input
                className="input" value={dangerText}
                onChange={(e) => setDangerText(e.target.value)}
                placeholder="RESTORE BACKUP or CLEAR ALL DATA"
                autoComplete="off"
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (dangerText.trim() === 'CLEAR ALL DATA') void clearAll();
                  else if (dangerText.trim() === 'RESTORE BACKUP') fileRef.current?.click();
                  else setError('Type RESTORE BACKUP or CLEAR ALL DATA exactly.');
                }}
              />
            </Field>
          </>
        )}
        <div className="btn-row">
          <button className="btn danger" onClick={clearAll}>Clear All Data (Start Fresh)</button>
        </div>
      </div>
    </div>
  );
}
