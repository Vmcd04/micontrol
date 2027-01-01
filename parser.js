const MONTHS_ES = {
  ene: '01', feb: '02', mar: '03', abr: '04', may: '05', jun: '06',
  jul: '07', ago: '08', sep: '09', oct: '10', nov: '11', dic: '12'
};

export async function sha256Hex(input) {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function normalizeDate(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export async function parseBankAlert({ from = '', subject = '', body = '', receivedAt = '' }) {
  const text = `${subject}\n${body}`.replace(/\r/g, '').trim();
  const lower = text.toLowerCase();
  const fromLower = from.toLowerCase();

  let entity = 'desconocido';
  let suggestedAccountId = 'caja_ahorros';
  let suggestedType = 'expense';
  let suggestedCategoryId = null;
  let amount = null;
  let date = receivedAt ? receivedAt.slice(0, 10) : '';
  let reason = subject || 'Movimiento bancario';
  const flags = [];
  let template = 'generic_fallback';

  // 1. Caja de Ahorros - Débito / Retención
  if (fromLower.includes('cajadeahorros.com.pa') && /compra en|retencion/i.test(text)) {
    template = 'caja_debit';
    entity = 'Caja de Ahorros';
    suggestedAccountId = 'caja_ahorros';
    suggestedType = 'expense';
    if (/retencion/i.test(text)) flags.push('Retención');

    const mAmt = text.match(/B\/\.\s*([\d,]+(?:\.\d{2})?)/i);
    if (mAmt) amount = Number(mAmt[1].replace(/,/g, ''));

    const mDate = text.match(/EN FECHA\s*(\d{2})\/(\d{2})\/(\d{4})/i);
    if (mDate) date = normalizeDate(mDate[3], mDate[2], mDate[1]);

    const mMerch = text.match(/COMPRA EN\s*\/?([^,]+?)(?=\s+POR\s+B\/|\s*,|$)/i);
    if (mMerch) reason = mMerch[1].trim();
  }

  // 2. Caja de Ahorros - ACH sin monto
  else if (
    fromLower.includes('noreplay@cajadeahorros.com.pa') ||
    /transferencia a otros bancos locales|pago a otros bancos locales|ach-/i.test(text)
  ) {
    template = 'caja_ach';
    entity = 'Caja de Ahorros';
    suggestedAccountId = 'caja_ahorros';
    suggestedType = 'expense';
    amount = null;
    flags.push('Monto pendiente');

    const mDate = text.match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{2}:\d{2}:\d{2})/);
    if (mDate) date = normalizeDate(mDate[3], mDate[2], mDate[1]);

    const mRef = text.match(/ACH-([A-Z0-9_-]+)/i);
    const mBenef = text.match(/Transferencia a\s+([^\n]+)/i);
    reason = mBenef
      ? `${mBenef[1].trim()}${mRef ? ` (ACH-${mRef[1]})` : ''}`
      : `ACH Caja de Ahorros${mRef ? ` #${mRef[1]}` : ''}`;
  }

  // 3. Banco General - Recarga de transporte
  else if (fromLower.includes('bgeneral.com') || /recarga de transporte/i.test(text)) {
    template = 'bgeneral_transit';
    entity = 'Banco General';
    suggestedAccountId = 'banco_general';
    suggestedType = 'expense';
    suggestedCategoryId = 'transport';

    const mAmt = text.match(/US\$\s*([\d,]+(?:\.\d{2})?)/i);
    if (mAmt) amount = Number(mAmt[1].replace(/,/g, ''));

    const mSvc = text.match(/recarga de\s+([^\n]+?)\s+por\s+US\$/i);
    reason = mSvc ? `Recarga ${mSvc[1].trim()}` : 'Recarga de transporte';
  }

  // 4. Yappy (3 variantes + fallback imagen/HTML)
  else if (fromLower.includes('yappy.com.pa') || /yappy/i.test(text)) {
    entity = 'Yappy';
    const mAmt = text.match(/\$\s*([\d,]+(?:\.\d{2})?)/);
    if (mAmt) amount = Number(mAmt[1].replace(/,/g, ''));

    const mDate = text.match(/(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\s+(\d{4})/i);
    if (mDate) date = normalizeDate(mDate[3], MONTHS_ES[mDate[2].toLowerCase()], mDate[1]);

    if (/te enviaste/i.test(text)) {
      template = 'yappy_self';
      suggestedType = 'transfer';
      suggestedAccountId = 'caja_ahorros';
      reason = 'Yappy entre cuentas';
    } else if (/te enviaron|enviado por/i.test(text)) {
      template = 'yappy_in';
      suggestedType = 'salary';
      suggestedAccountId = 'caja_ahorros';
      const mFrom = text.match(/Enviado por\s*\n+([^\n]+)/i);
      reason = mFrom ? `Yappy recibido de ${mFrom[1].trim()}` : 'Yappy recibido';
    } else if (/enviaste|enviado a/i.test(text)) {
      template = 'yappy_out';
      suggestedType = 'expense';
      suggestedAccountId = 'caja_ahorros';
      const mTo = text.match(/Enviado a\s*\n+([^\n]+)/i);
      reason = mTo ? `Yappy enviado a ${mTo[1].trim()}` : 'Yappy enviado';
    } else {
      template = 'yappy_media_fallback';
      flags.push('Revisar adjunto/imagen');
    }
  }

  // 5. TowerBank - ACH
  else if (fromLower.includes('towerbank.com') || /aviso de transferencia a otros bancos locales/i.test(text)) {
    template = 'towerbank_ach';
    entity = 'TowerBank';
    suggestedAccountId = 'towerbank';

    const mAmt = text.match(/Monto:\s*([\d,]+(?:\.\d{2})?)/i);
    if (mAmt) amount = Number(mAmt[1].replace(/,/g, ''));

    const mDate = text.match(/Fecha de (?:finalización|creación):\s*(\d{2})-([A-Za-z]{3})\.?-(\d{2})/i);
    if (mDate) {
      const mKey = mDate[2].toLowerCase();
      if (MONTHS_ES[mKey]) date = normalizeDate(`20${mDate[3]}`, MONTHS_ES[mKey], mDate[1]);
    }

    const holders = [...text.matchAll(/Titular:\s*([^\n]+)/gi)].map(x => x[1].trim().toLowerCase());
    suggestedType = holders.length >= 2 && holders[0] === holders[1] ? 'transfer' : 'expense';
    reason = suggestedType === 'transfer'
      ? 'Transferencia interna TowerBank'
      : 'Transferencia ACH TowerBank';
  }

  // 6. Fallback genérico para movimientos esporádicos
  else {
    const mAmt = text.match(/(?:B\/\.|US\$|\$)\s*([\d,]+(?:\.\d{2})?)/i);
    if (mAmt) amount = Number(mAmt[1].replace(/,/g, ''));
    flags.push('Formato no mapeado');
  }

  if (amount == null || Number.isNaN(amount) || amount <= 0) {
    amount = null;
    if (!flags.includes('Monto pendiente')) flags.push('Monto pendiente');
  }

  const fingerprintBase = [
    template,
    entity,
    date || 'sin-fecha',
    amount ?? 'pending',
    reason.toLowerCase(),
    lower.slice(0, 120)
  ].join('|');

  const fingerprint = await sha256Hex(fingerprintBase);

  return {
    fingerprint,
    source: 'email',
    entity,
    template,
    rawText: text,
    status: 'pending',
    flags,
    parsed: {
      date,
      amount,
      reason,
      suggestedType,
      suggestedAccountId,
      suggestedCategoryId
    },
    createdAt: new Date().toISOString()
  };
}
