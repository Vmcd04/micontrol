import { BANKS, findAccount, subscribeInbox, approveInboxItem, dismissInboxItem, importApproved } from './inbox.js';

const TYPES = { expense: 'Gasto', fixed_expense: 'Gasto fijo', transfer: 'Transferencia', salary: 'Salario', extra_income: 'Ingreso extra' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const opt = (value, label, selected) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;

function accountOptions(state, key) {
  const missing = Object.keys(BANKS).filter(k => !findAccount(state, k));
  const selected = key ? (findAccount(state, key)?.id || 'new:' + key) : '';
  return opt('', '— Elige —', selected)
    + state.accounts.map(a => opt(a.id, a.name, selected)).join('')
    + missing.map(k => opt('new:' + k, `Crear ${BANKS[k]}`, selected)).join('');
}

export function mountReview(db, uid) {
  const box = document.getElementById('reviewList');
  const badge = document.getElementById('inboxBadge');
  const tab = document.querySelector('[data-tab="review"]');
  let items = [];
  let busy = 0, loaded = false, active = true, stop = null;

  // Avisa qué queda por revisar, solo cuando no hay una aprobación a medio guardar.
  const report = () => window.setPendingDates(
    active && loaded && !busy ? items.map(i => i.parsed?.date || '') : null);

  function draw() {
    const state = window.getState();
    badge.textContent = items.length;
    box.innerHTML = items.length ? items.map((item, i) => {
      const p = item.parsed || {};
      return `<div class="acc-card review" data-i="${i}">
        <div class="acc-head"><strong>${esc(item.entity)}</strong><span class="muted">${esc((item.flags || []).join(' · '))}</span></div>
        <label>Fecha <input type="date" class="r-date" value="${esc(p.date)}"></label>
        <label>Monto <input type="number" step="0.01" class="r-amount" value="${esc(p.amount)}"></label>
        <label>Tipo <select class="r-type">${Object.entries(TYPES).map(([k, l]) => opt(k, l, p.suggestedType)).join('')}</select></label>
        <label>Cuenta <select class="r-account">${accountOptions(state, p.suggestedAccountId)}</select></label>
        <label>Cuenta destino (solo transferencias) <select class="r-to">${accountOptions(state, p.toAccountId)}</select></label>
        <label>Categoría (solo gastos) <select class="r-cat">${state.categories.map(c => opt(c.id, c.name, p.suggestedCategoryId === 'transport' && c.name === 'Transporte' ? c.id : '')).join('')}</select></label>
        <label>Motivo <input type="text" class="r-reason" value="${esc(p.reason)}"></label>
        <details><summary>Ver correo original</summary><pre style="white-space:pre-wrap">${esc(item.rawText)}</pre></details>
        <button type="button" data-act="ok">Aprobar</button> <button type="button" data-act="no">Descartar</button>
      </div>`;
    }).join('') : '<p class="muted">No hay movimientos pendientes.</p>';
  }

  box.onclick = async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const card = btn.closest('.review');
    const item = items[card.dataset.i];
    const val = (c) => card.querySelector(c).value;
    card.querySelectorAll('button').forEach(b => b.disabled = true);
    busy++;
    report();
    try {
      if (btn.dataset.act === 'no') await dismissInboxItem(db, uid, item.id);
      else await approveInboxItem(db, uid, item, {
        date: val('.r-date'), amount: Number(val('.r-amount')), type: val('.r-type'),
        account: val('.r-account'), toAccount: val('.r-to'), category: val('.r-cat'), reason: val('.r-reason').trim()
      });
    } catch (err) {
      alert(err.message);
      card.querySelectorAll('button').forEach(b => b.disabled = false);
    } finally {
      busy--;
      report();
    }
  };

  tab.addEventListener('click', draw);
  importApproved(db, uid)
    .then(() => {
      if (!active) return;
      stop = subscribeInbox(db, uid, (list) => { items = list; loaded = true; draw(); report(); },
        (err) => { box.textContent = 'Error al leer la revisión: ' + err.code; });
    })
    .catch(err => { box.textContent = 'Error al cargar la revisión: ' + (err.code || err.message); });

  return () => {
    active = false;
    report();
    if (stop) stop();
    tab.removeEventListener('click', draw);
    box.innerHTML = '';
    badge.textContent = '0';
  };
}
