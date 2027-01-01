import {
  collection, doc, updateDoc, runTransaction,
  onSnapshot, query, where
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

export function subscribeInbox(db, uid, onItems, onError) {
  const q = query(
    collection(db, 'users', uid, 'inbox'),
    where('status', '==', 'pending')
  );
  return onSnapshot(q, (snap) => {
    const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    onItems(items);
  }, onError);
}

export async function dismissInboxItem(db, uid, itemId) {
  const ref = doc(db, 'users', uid, 'inbox', itemId);
  await updateDoc(ref, {
    status: 'dismissed',
    dismissedAt: new Date().toISOString()
  });
}

export async function approveInboxItem(db, uid, itemId, editedParsed, commitTransactionFn) {
  const amount = Number(editedParsed.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Monto pendiente: ingresa un monto mayor a 0 antes de aprobar.');
  }

  const type = editedParsed.suggestedType;
  const accountId = editedParsed.suggestedAccountId;
  const toAccountId = type === 'transfer' ? (editedParsed.toAccountId || null) : null;

  if (type === 'transfer' && (!toAccountId || toAccountId === accountId)) {
    throw new Error('Transferencia inválida: elige una cuenta destino distinta a la de origen.');
  }

  const inboxRef = doc(db, 'users', uid, 'inbox', itemId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(inboxRef);
    if (!snap.exists()) throw new Error('El borrador ya no existe.');
    const data = snap.data();
    if (data.status !== 'pending') throw new Error('Este borrador ya fue aprobado o descartado.');

    tx.update(inboxRef, {
      status: 'approved',
      approvedAt: new Date().toISOString(),
      parsed: { ...data.parsed, ...editedParsed, amount, toAccountId }
    });

    // Se guarda en la misma transacción: o se hacen ambas escrituras o ninguna.
    commitTransactionFn(tx, {
      date: editedParsed.date,
      amount,
      reason: editedParsed.reason,
      type,
      accountId,
      toAccountId,
      categoryId: editedParsed.suggestedCategoryId || data.parsed?.suggestedCategoryId || null,
      fingerprint: itemId
    });
  });
}
