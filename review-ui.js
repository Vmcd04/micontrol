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
        .map(f => `<span class="flag ${/pendiente|retención/i.test(f) ? 'flag-warn' : ''}">${f}</span>`)
        .join('');

      return `
        <article class="inbox-card ${missingAmount ? 'needs-amount' : ''}" data-id="${item.id}">
          <div class="inbox-head">
            <strong>${item.entity}</strong>
            <div class="flags">${flagsHtml}</div>
          </div>

          <div class="inbox-grid">
            <label>Fecha
              <input type="date" class="f-date" value="${p.date || ''}">
            </label>
            <label>Monto ($)
              <input type="number" step="0.01" min="0.01" class="f-amount"
                placeholder="Monto pendiente" value="${p.amount ?? ''}">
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
                    ${ACCOUNTS.map(a => `<option value="${a.id}" ${p.toAccountId === a.id ? 'selected' : ''}>${a.label}</option>`).join('')}
                  </select>
                </label>
                
            <label class="span-2">Motivo / Comercio
              <input type="text" class="f-reason" value="${(p.reason || '').replace(/"/g, '&quot;')}">
            </label>
          </div>

          <details class="raw-box">
            <summary>Ver correo original</summary>
            <pre>${(item.rawText || '').replace(/</g, '&lt;')}</pre>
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
            approveBtn.addEventListener('click', async () => {
      approveBtn.disabled = true;

      const typeVal = card.querySelector('.f-type').value;
      const accountIdVal = card.querySelector('.f-account').value;
      const toAccountIdVal = card.querySelector('.f-to-account')?.value || null;

      if (typeVal === 'transfer' && (!toAccountIdVal || accountIdVal === toAccountIdVal)) {
        alert('En una transferencia, la cuenta destino debe ser distinta a la cuenta origen.');
        approveBtn.disabled = false;
        return;
      }
      try {
        await approveInboxItem(db, uid, id, {

        try {
          await approveInboxItem(db, uid, id, {
            date: card.querySelector('.f-date').value,
            amount: Number(amtInput.value),
            reason: card.querySelector('.f-reason').value.trim(),
            suggestedType: card.querySelector('.f-type').value,
            suggestedAccountId: card.querySelector('.f-account').value, 
                      toAccountId:
            card.querySelector('.f-type').value === 'transfer'
              ? (card.querySelector('.f-to-account')?.value || null)
              : null,
 
          }, commitTransactionFn);
        } catch (err) {
          alert(err.message);
          approveBtn.disabled = false;
        }
      });

      dismissBtn.addEventListener('click', async () => {
        await dismissInboxItem(db, uid, id);
      });
    });
  });
}
