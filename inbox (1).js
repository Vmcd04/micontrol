import {
  collection, doc, setDoc, getDoc, updateDoc, runTransaction,
  onSnapshot, query, where
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { parseBankAlert } from './parser.js';

export function subscribeInbox(db, uid, onItems) {
  const q = query(
    collection(db, 'users', uid, 'inbox'),
    where('status', '==', 'pending')
  );
  return onSnapshot(q, (snap) => {
    const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    onItems(items);
  });
}

export async function ingestInboxItem(db, uid, draft) {
  const ref = doc(db, 'users', uid, 'inbox', draft.fingerprint);
  const existing = await getDoc(ref);
  if (existing.exists()) return { duplicate: true, id: ref.id };
  await setDoc(ref, draft);
  return { duplicate: false, id: ref.id };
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

export async function seedMockInbox(db, uid) {
  const samples = [
    {
      from: 'alertas.cajaenlinea@cajadeahorros.com.pa',
      subject: 'Alerta de Transacción',
      body: 'CAJA DE AHORROS LE INFORMA QUE EN SU CUENTA (XXXX) SE REGISTRO UNA RETENCION POR COMPRA EN /CRUNCHYROLL COM'
    },
    {
      from: 'noreply@cajadeahorros.com.pa',
      subject: 'Transferencia a Otros Bancos Locales',
      body: 'Pago a Otros Bancos Locales\nTransferencia a Proveedor Demo\n11-12-2026 13:44:47\nNACH-TEST01'
    },
    {
      from: 'mensajesyalertas@bgeneral.com',
      subject: 'Recarga de transporte',
      body: 'Tu recarga de METRO Y METROBUS por US$2.00 realizada por BANCA MOVIL fue REALIZADA.',
      receivedAt: '2026-12-31T12:00:00Z'
    },
    {
      from: 'notificaciones@yappy.com.pa',
      subject: '¡Te enviaste un Yappy!',
      body: 'Te enviaste por Yappy $ 50.00\nDesde Caja de Ahorros\nHacia Banco General\n31 dic 2026 09:03 a. m.'
    },
    {
      from: 'smtpbackoffice@towerbank.com',
      subject: 'Aviso de transferencia a otros bancos locales emitida',
      body: 'Titular: Juan\nTitular: Juan\nMonto: 100.00\nFecha de finalización: 26-Dic.-26 13:24\nMensaje: Transaccion'
    }
  ];

  const results = [];
  for (const s of samples) {
    const draft = await parseBankAlert(s);
    results.push(await ingestInboxItem(db, uid, draft));
  }
  return results;
}
