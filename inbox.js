import { collection, doc, getDocs, updateDoc, writeBatch, onSnapshot, query, where }
  from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';

export const BANKS = { caja_ahorros: 'Caja de Ahorros', banco_general: 'Banco General', towerbank: 'TowerBank' };
const norm = (s) => String(s || '').toLowerCase().trim();
export const findAccount = (state, key) =>
  state.accounts.find(a => a.id === key || (BANKS[key] && norm(a.name) === norm(BANKS[key])));

// Devuelve el id real de la cuenta; si es un banco que aún no existe, lo crea.
function accountId(state, value) {
  const key = value.replace('new:', '');
  const found = findAccount(state, key);
  if (found) return found.id;
  if (!BANKS[key]) throw new Error('Elige una cuenta.');
  state.accounts.push({ id: key, name: BANKS[key], type: 'bank', openingBalance: 0, annualInterestRate: 0 });
  return key;
}

const userPayload = (state) => ({ payload: JSON.stringify(state), updatedAt: new Date().toISOString() });

export function subscribeInbox(db, uid, onItems, onError) {
  const q = query(collection(db, 'users', uid, 'inbox'), where('status', '==', 'pending'));
  return onSnapshot(q, (snap) => {
    const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    items.sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')));
    onItems(items);
  }, onError);
}

export const dismissInboxItem = (db, uid, id) =>
  updateDoc(doc(db, 'users', uid, 'inbox', id), { status: 'dismissed', dismissedAt: new Date().toISOString() });

export async function approveInboxItem(db, uid, item, v) {
  if (!(v.amount > 0)) throw new Error('Ingresa un monto mayor a 0.');
  if (!v.date) throw new Error('Ingresa la fecha.');
  const state = structuredClone(window.getState());
  const from = accountId(state, v.account);
  const to = v.type === 'transfer' ? accountId(state, v.toAccount) : null;
  if (from === to) throw new Error('La cuenta origen y destino deben ser distintas.');
  const id = 'tx-mail-' + item.id;
  if (!state.transactions.some(t => t.id === id)) {
    state.transactions.push({
      id, type: v.type, amount: v.amount, date: v.date, time: item.receivedAt || '',
      reason: v.reason.replace(/[<>"]/g, '') || 'Movimiento',
      accountId: from, toAccountId: to,
      categoryId: ['expense', 'fixed_expense'].includes(v.type) ? v.category : null
    });
  }
  // Ambas escrituras juntas: o se guardan las dos o ninguna.
  const batch = writeBatch(db);
  batch.set(doc(db, 'users', uid), userPayload(state));
  batch.update(doc(db, 'users', uid, 'inbox', item.id), { status: 'approved', approvedAt: new Date().toISOString() });
  await batch.commit();
  window.applyState(state);
}

// Recupera (una sola vez) lo que aprobaste con la versión anterior de En Revisión.
export async function importApproved(db, uid) {
  const snap = await getDocs(collection(db, 'users', uid, 'transactions'));
  const pending = snap.docs.filter(d => !d.data().imported);
  if (!pending.length) return;
  const state = structuredClone(window.getState());
  const batch = writeBatch(db);
  for (const d of pending) {
    const t = d.data();
    const id = 'tx-mail-' + d.id;
    if (!state.transactions.some(x => x.id === id)) {
      state.transactions.push({
        id, type: t.type, amount: Number(t.amount), date: t.date, time: t.createdAt || '',
        reason: String(t.reason || 'Movimiento').replace(/[<>"]/g, ''),
        accountId: accountId(state, t.accountId),
        toAccountId: t.toAccountId ? accountId(state, t.toAccountId) : null,
        categoryId: t.type === 'expense' ? (state.categories[state.categories.length - 1]?.id || null) : null
      });
    }
    batch.update(d.ref, { imported: true });
  }
  batch.set(doc(db, 'users', uid), userPayload(state));
  await batch.commit();
  window.applyState(state);
}
