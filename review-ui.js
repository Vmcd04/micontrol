import { subscribeInbox, approveInboxItem, dismissInboxItem } from './inbox.js';

const ACCOUNTS = [
  { id: 'caja_ahorros', label: 'Caja de Ahorros' },
  { id: 'banco_general', label: 'Banco General' },
  { id: 'towerbank', label: 'TowerBank' }
];

const TYPES = [
  { id: 'expense', label: 'Gasto' },
  { id: 'transfer', label: 'Transferencia' },
  { id: 'salary', label: 'Ingreso' }
];

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export function mountReviewTab({ db, uid, containerId = 'review-view', badgeId = 'inbox-badge', commitTransactionFn }) {
  const container = document.getElementById(containerId);
  const badge = document.getElementById(badgeId);
  if (!container) return () => {};

  return subscribeInbox(db, uid, (items) => {
    if (badge) badge.textContent = String(items.length);

    if (!items.length) {
      container.innerHTML = '<p class="empty-inbox">No hay movimientos pendientes en revisión.</p>';
      return;
    }

    container.innerHTML = items.map(item => {
      const p = item.parsed || {};
      const missingAmount = p.amount == null || Number(p.amount) <= 0;
      const flagsHtml = (item.flags || [])
        .map(f => `<span class="flag ${/pendiente|retención/i.test(f) ? 'flag-warn' : ''}">${escapeHtml(f)}</span>`)
        .join('');

      return `
        <article class="inbox-card ${missingAmount ? 'needs-amount' : ''}" data-id="${escapeHtml(item.id)}">
          <div class="inbox-head">
            <strong>${escapeHtml(item.entity)}</strong>
            <div class="flags">${flagsHtml}</div>
          </div>

          <div class="inbox-grid">
            <label>Fecha
              <input type="date" class="f-date" value="${escapeHtml(p.date)}">
            </label>
            <label>Monto ($)
              <input type="number" step="0.01" min="0.01" class="f-amount"
                placeholder="Monto pendiente" value="${escapeHtml(p.amount)}">
            </label>
            <label>Tipo
              <select class="f-type">
                ${TYPES.map(t => `<option value="${t.id}" ${p.suggestedType === t.id ? 'selected' : ''}>${t.label}</option>`).join('')}
              </select>
            </label>
            <label>Cuenta
              <select class="f-account">
                ${ACCOUNTS.map(a => `<option value="${a.id}" ${p.suggestedAccountId === a.id ? 'selected' : ''}>${a.label}</option>`).join('')}
              </select>
            </label>
                            <label class="to-account-wrap" style="display:${p.suggestedType === 'transfer' ? 'block' : 'none'}">
                  Cuenta destino
                  <select class="f-to-account">
                    <option value="">— Elige —</option>
                    ${ACCOUNTS.map(a => `<option value="${a.id}" ${p.toAccountId === a.id ? 'selected' : ''}>${a.label}</option>`).join('')}
                  </select>
                </label>
                
            <label class="span-2">Motivo / Comercio
              <input type="text" class="f-reason" value="${escapeHtml(p.reason)}">
            </label>
          </div>

          <details class="raw-box">
            <summary>Ver correo original</summary>
            <pre>${escapeHtml(item.rawText)}</pre>
          </details>

          <div class="inbox-actions">
            <button type="button" class="btn-approve" ${missingAmount ? 'disabled' : ''}>Aprobar</button>
            <button type="button" class="btn-dismiss">Descartar</button>
          </div>
        </article>
      `;
    }).join('');

    container.querySelectorAll('.inbox-card').forEach(card => {
      const id = card.dataset.id;
      const amtInput = card.querySelector('.f-amount');
      const approveBtn = card.querySelector('.btn-approve');
      const dismissBtn = card.querySelector('.btn-dismiss');

      amtInput.addEventListener('input', () => {
        const val = Number(amtInput.value);
        const ok = Number.isFinite(val) && val > 0;
        approveBtn.disabled = !ok;
        card.classList.toggle('needs-amount', !ok);
      });
            const typeSelect = card.querySelector('.f-type');
      const toAccountWrap = card.querySelector('.to-account-wrap');
      const syncTransferUI = () => {
        if (toAccountWrap) {
          toAccountWrap.style.display = typeSelect.value === 'transfer' ? 'block' : 'none';
        }
      };
      typeSelect.addEventListener('change', syncTransferUI);
      syncTransferUI();


      approveBtn.addEventListener('click', async () => {
        approveBtn.disabled = true;

        const type = typeSelect.value;
        const accountId = card.querySelector('.f-account').value;
        const toAccountId = type === 'transfer'
          ? (card.querySelector('.f-to-account')?.value || null)
          : null;

        if (type === 'transfer' && (!toAccountId || toAccountId === accountId)) {
          alert('En una transferencia, la cuenta destino debe ser distinta a la cuenta origen.');
          approveBtn.disabled = false;
          return;
        }

        try {
          await approveInboxItem(db, uid, id, {
            date: card.querySelector('.f-date').value,
            amount: Number(amtInput.value),
            reason: card.querySelector('.f-reason').value.trim(),
            suggestedType: type,
            suggestedAccountId: accountId,
            toAccountId
          }, commitTransactionFn);
        } catch (err) {
          alert(err.message);
          approveBtn.disabled = false;
        }
      });

      dismissBtn.addEventListener('click', async () => {
        try {
          await dismissInboxItem(db, uid, id);
        } catch (err) {
          alert(err.message);
        }
      });
    });
  }, (err) => {
    console.error('Firestore inbox error:', err);
    container.innerHTML = `<p class="empty-inbox">Error al leer la revisión: ${escapeHtml(err.code || err.message)}</p>`;
  });
}
