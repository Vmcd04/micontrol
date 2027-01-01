const PROJECT_ID = 'micontrol-gastos';
const TARGET_UID = 'FpYPXgUw7nZZNxle7uQVhZRXvU23';
const PROCESSED_LABEL = 'MiControl_Procesado';

// Consulta de alertas bancarias aún no procesadas
const BANK_QUERY =
  'from:(cajadeahorros.com.pa OR bgeneral.com OR yappy.com.pa OR towerbank.com) -label:' +
  PROCESSED_LABEL;

function syncBankEmails() {
  const label = getOrCreateLabel_(PROCESSED_LABEL);
  const threads = GmailApp.search(BANK_QUERY, 0, 25);

  if (!threads.length) {
    Logger.log('Sin correos nuevos para procesar.');
    return;
  }

  let created = 0;
  let duplicates = 0;
  let errors = 0;

  for (const thread of threads) {
    const messages = thread.getMessages();
    let threadOk = true;

    for (const msg of messages) {
      const from = msg.getFrom();
      const subject = msg.getSubject();
      const body = msg.getPlainBody() || '';
      const receivedAt = msg.getDate().toISOString();
      const fingerprint = 'gmail_' + msg.getId();

      const draft = parseBankEmail_(from, subject, body, receivedAt, fingerprint);
      const result = writeDraftToFirestore_(draft);

      if (result === 'created') created++;
      else if (result === 'duplicate') duplicates++;
      else {
        errors++;
        threadOk = false;
        Logger.log('Error al guardar ' + fingerprint + ': ' + result);
      }
    }

    // Solo etiquetamos el hilo si todos sus mensajes se guardaron o ya existían
    if (threadOk) {
      thread.addLabel(label);
    }
  }

  Logger.log(
    'Sync terminado -> nuevos: ' + created + ', duplicados: ' + duplicates + ', errores: ' + errors
  );
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

function parseBankEmail_(from, subject, body, receivedAt, fingerprint) {
  const text = subject + '\n' + body;
  const lower = (from + ' ' + text).toLowerCase();

  let entity = 'Banco';
  let suggestedAccountId = 'caja_ahorros';

  if (lower.includes('cajadeahorros') || lower.includes('caja de ahorros')) {
    entity = 'Caja de Ahorros';
    suggestedAccountId = 'caja_ahorros';
  } else if (lower.includes('bgeneral') || lower.includes('banco general')) {
    entity = 'Banco General';
    suggestedAccountId = 'banco_general';
  } else if (lower.includes('towerbank')) {
    entity = 'TowerBank';
    suggestedAccountId = 'towerbank';
  } else if (lower.includes('yappy')) {
    entity = 'Yappy';
    suggestedAccountId = 'caja_ahorros';
  }

  let suggestedType = 'expense';
  let toAccountId = null;

  const isTransfer =
    lower.includes('transferencia') ||
    lower.includes('te enviaste un yappy') ||
    lower.includes('entre cuentas');

  if (isTransfer) {
    suggestedType = 'transfer';
    if (lower.includes('hacia banco general') || lower.includes('a banco general')) {
      toAccountId = 'banco_general';
    } else if (lower.includes('hacia caja de ahorros') || lower.includes('a caja de ahorros')) {
      toAccountId = 'caja_ahorros';
    } else if (lower.includes('hacia towerbank') || lower.includes('a towerbank')) {
      toAccountId = 'towerbank';
    }
    // Evita autotransferencia redundante si el parser detectó el mismo origen y destino
    if (toAccountId && toAccountId === suggestedAccountId) {
      toAccountId = null;
    }
  }

  // Extrae montos típicos (US$2.00, $ 50.00, Monto: 100.00)
  let amount = null;
  const match = text.match(/(?:US\$|\$|Monto:\s*)\s*([\d,]+\.\d{2})/i);
  if (match) {
    const parsedAmt = parseFloat(match[1].replace(/,/g, ''));
    if (Number.isFinite(parsedAmt) && parsedAmt > 0) {
      amount = parsedAmt;
    }
  }

  const flags = [];
  if (amount === null) flags.push('Monto pendiente');
  if (lower.includes('retencion') || lower.includes('retención')) flags.push('Retención');
  if (suggestedType === 'transfer' && !toAccountId) flags.push('Destino pendiente');

  return {
    fingerprint: fingerprint,
    status: 'pending',
    entity: entity,
    receivedAt: receivedAt,
    rawText: ('De: ' + from + '\nAsunto: ' + subject + '\n\n' + body).slice(0, 2500),
    flags: flags,
    parsed: {
      date: receivedAt.slice(0, 10),
      amount: amount,
      reason: (subject || 'Alerta bancaria').slice(0, 80),
      suggestedType: suggestedType,
      suggestedAccountId: suggestedAccountId,
      toAccountId: toAccountId,
      suggestedCategoryId: null
    }
  };
}

function writeDraftToFirestore_(draft) {
  const baseUrl =
    'https://firestore.googleapis.com/v1/projects/' +
    PROJECT_ID +
    '/databases/(default)/documents/users/' +
    encodeURIComponent(TARGET_UID) +
    '/inbox';

  const url = baseUrl + '?documentId=' + encodeURIComponent(draft.fingerprint);

  const payload = {
    fields: {
      fingerprint: { stringValue: draft.fingerprint },
      status: { stringValue: draft.status },
      entity: { stringValue: draft.entity },
      receivedAt: { stringValue: draft.receivedAt },
      rawText: { stringValue: draft.rawText },
      flags: {
        arrayValue: {
          values: draft.flags.map(function (f) {
            return { stringValue: f };
          })
        }
      },
      parsed: {
        mapValue: {
          fields: {
            date: { stringValue: draft.parsed.date },
            amount:
              draft.parsed.amount !== null
                ? { doubleValue: draft.parsed.amount }
                : { nullValue: null },
            reason: { stringValue: draft.parsed.reason },
            suggestedType: { stringValue: draft.parsed.suggestedType },
            suggestedAccountId: { stringValue: draft.parsed.suggestedAccountId },
            toAccountId: draft.parsed.toAccountId
              ? { stringValue: draft.parsed.toAccountId }
              : { nullValue: null },
            suggestedCategoryId: { nullValue: null }
          }
        }
      }
    }
  };

  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  if (code === 200) return 'created';
  if (code === 409) return 'duplicate';
  return 'HTTP ' + code + ' - ' + res.getContentText();
}
