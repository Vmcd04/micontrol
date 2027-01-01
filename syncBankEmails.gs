const PROJECT_ID = 'micontrol-gastos';
const TARGET_UID = 'fpYPXgUw7nZZNxle7uQVhZRXvU23';
const PROCESSED_LABEL = 'MiControl_Procesado_v2';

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

      if (isNotMovement_(subject, body)) {
        Logger.log('Omitido (no es un movimiento): ' + subject);
        thread.addLabel(getOrCreateLabel_('MiControl_Omitido'));
        continue;
      }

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

// Prudente: solo omite avisos conocidos, o correos sin monto y sin palabras de movimiento.
function isNotMovement_(subject, body) {
  if (/inicio de sesi[oó]n|horario especial|horarios? de atenci[oó]n|gu[ií]a para|buenas obras/i.test(subject)) {
    return true;
  }
  const text = subject + '\n' + body;
  const hasAmount = /(B\/\.|US\$|\$|Monto:)\s*\d/i.test(text);
  const hasMovement = /compra|retenci[oó]n|transferencia|pago|recarga|yappy|d[eé]bito|retiro|dep[oó]sito|ach-/i.test(text);
  return !hasAmount && !hasMovement;
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

function parseBankEmail_(from, subject, body, receivedAt, fingerprint) {
  const text = (subject + '\n' + body).replace(/\r/g, '');
  const sender = from.toLowerCase();
  const months = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6,
                   jul: 7, ago: 8, sep: 9, oct: 10, nov: 11, dic: 12 };
  const pad = function (n) { return ('0' + n).slice(-2); };
  const ymd = function (y, m, d) { return y + '-' + pad(m) + '-' + pad(d); };
  const money = function (re) {
    const m = text.match(re);
    return m ? parseFloat(m[1].replace(/,/g, '')) : null;
  };

  let entity = 'Banco';
  let account = 'caja_ahorros';
  let type = 'expense';
  let toAccountId = null;
  let categoryId = null;
  let reason = subject || 'Alerta bancaria';
  // Fecha en hora de Panamá (en UTC, los correos de la noche caen al día siguiente)
  let date = Utilities.formatDate(new Date(receivedAt), 'America/Panama', 'yyyy-MM-dd');
  let amount = money(/(?:B\/\.|US\$|\$|Monto:)\s*([\d,]+(?:\.\d{2})?)/i);
  const flags = [];
  let m;

  // El banco se decide por el remitente, no por lo que mencione el texto
  if (sender.includes('yappy.com.pa')) {
    entity = 'Yappy';
    m = text.match(/(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\s+(\d{4})/i);
    if (m) date = ymd(m[3], months[m[2].toLowerCase()], m[1]);

    if (/te enviaste/i.test(text)) {
      type = 'transfer';
      reason = 'Yappy entre cuentas';
      if (/hacia\s+banco general/i.test(text)) toAccountId = 'banco_general';
      else if (/hacia\s+towerbank/i.test(text)) toAccountId = 'towerbank';
    } else if (/te enviaron|enviado por/i.test(text)) {
      type = 'salary';
      m = text.match(/Enviado por\s*\n+([^\n]+)/i);
      reason = m ? 'Yappy recibido de ' + m[1].trim() : 'Yappy recibido';
    } else if (/enviaste|enviado a/i.test(text)) {
      m = text.match(/Enviado a\s*\n+([^\n]+)/i);
      reason = m ? 'Yappy enviado a ' + m[1].trim() : 'Yappy enviado';
    } else {
      flags.push('Revisar adjunto/imagen');
    }
  } else if (sender.includes('cajadeahorros.com.pa')) {
    entity = 'Caja de Ahorros';
    if (/compra en|retenci[oó]n/i.test(text)) {
      m = text.match(/EN FECHA\s*(\d{2})\/(\d{2})\/(\d{4})/i);
      if (m) date = ymd(m[3], m[2], m[1]);
      m = text.match(/COMPRA EN\s*\/?([^,]+?)(?=\s+POR\s+B\/|\s*,|\n|$)/i);
      if (m) reason = m[1].trim();
    } else if (/otros bancos locales|ach-/i.test(text)) {
      m = text.match(/(\d{2})-(\d{2})-(\d{4})\s+\d{2}:\d{2}/);
      if (m) date = ymd(m[3], m[2], m[1]);
      m = text.match(/Transferencia a\s+(?!otros)([^\n]+)/i);
      reason = m ? m[1].trim() : 'ACH Caja de Ahorros';
    }
  } else if (sender.includes('bgeneral.com')) {
    entity = 'Banco General';
    account = 'banco_general';
    if (/recarga de/i.test(text)) {
      categoryId = 'transport';
      m = text.match(/recarga de\s+([^\n]+?)\s+por\s+US\$/i);
      reason = m ? 'Recarga ' + m[1].trim() : 'Recarga de transporte';
    }
  } else if (sender.includes('towerbank.com')) {
    entity = 'TowerBank';
    account = 'towerbank';
    m = text.match(/Fecha de (?:finalización|creación):\s*(\d{2})-([a-z]{3})\.?-(\d{2})/i);
    if (m && months[m[2].toLowerCase()]) date = ymd('20' + m[3], months[m[2].toLowerCase()], m[1]);
    const holders = (text.match(/Titular:[^\n]+/gi) || []).map(function (h) {
      return h.trim().toLowerCase();
    });
    if (holders.length >= 2 && holders[0] === holders[1]) {
      type = 'transfer';
      reason = 'Transferencia entre cuentas propias';
    }
  } else {
    flags.push('Formato no mapeado');
  }

  if (!(amount > 0)) {
    amount = null;
    flags.push('Monto pendiente');
  }
  if (/retenci[oó]n/i.test(text)) flags.push('Retención');
  if (type === 'transfer' && !toAccountId) flags.push('Destino pendiente');

  return {
    fingerprint: fingerprint,
    status: 'pending',
    entity: entity,
    receivedAt: receivedAt,
    rawText: ('De: ' + from + '\nAsunto: ' + subject + '\n\n' + body).slice(0, 2500),
    flags: flags,
    parsed: {
      date: date,
      amount: amount,
      reason: reason.slice(0, 80),
      suggestedType: type,
      suggestedAccountId: account,
      toAccountId: toAccountId,
      suggestedCategoryId: categoryId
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
            suggestedCategoryId: draft.parsed.suggestedCategoryId
              ? { stringValue: draft.parsed.suggestedCategoryId }
              : { nullValue: null }
          }
        }
      }
    }
  };

  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    // Se autentica con tu cuenta de Google (dueña del proyecto de Firebase)
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  if (code === 200) return 'created';
  if (code === 409) return 'duplicate';
  return 'HTTP ' + code + ' - ' + res.getContentText();
}
