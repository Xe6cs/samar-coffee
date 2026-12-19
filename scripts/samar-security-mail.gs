// Standalone, private Google Apps Script. Run setupSamarAlerts once as the sender.
// No credentials belong in this file. Pair only the SHA-256 fingerprint.
function setupSamarAlerts() {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const props = PropertiesService.getScriptProperties();
    let key = props.getProperty('mailKey');
    if (!key) {
      key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
      props.setProperty('mailKey', key);
    }
    const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key)
      .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
    if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'sendSamarAlerts')) {
      ScriptApp.newTrigger('sendSamarAlerts').timeBased().everyMinutes(5).create();
    }
    console.log('Samar SHA-256: ' + digest);
  } finally {
    lock.releaseLock();
  }
}

function sendSamarAlerts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const key = props.getProperty('mailKey');
    if (!key) return;
    const quota = Math.min(10, MailApp.getRemainingDailyQuota());
    const outstanding = JSON.parse(props.getProperty('receipts') || '[]');
    const jobs = fetchSamarBatch_(key, outstanding, quota);
    if (jobs === null) return;
    props.deleteProperty('receipts');
    const done = [];
    let failed = false;
    for (const job of jobs) {
      try {
        deliverSamarMessage_(job);
      } catch (_) {
        failed = true;
        continue;
      }
      done.push(job.lease);
      props.setProperty('receipts', JSON.stringify(done));
    }
    if (done.length && fetchSamarBatch_(key, done, 0) !== null) props.deleteProperty('receipts');
    if (failed) throw new Error('Samar delivery pending. A later run will retry.');
  } finally {
    lock.releaseLock();
  }
}

function fetchSamarBatch_(key, receipts, capacity) {
  const response = UrlFetchApp.fetch('https://samar-management.netlify.app/api/auth/security-mail', {
    method: 'post', contentType: 'application/json', followRedirects: false,
    validateHttpsCertificates: true, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({receipts: receipts, capacity: capacity})
  });
  if (response.getResponseCode() === 401) return null;
  if (response.getResponseCode() !== 200) throw new Error('Samar mail endpoint unavailable');
  const jobs = JSON.parse(response.getContentText()).messages;
  if (!Array.isArray(jobs) || jobs.length > capacity) throw new Error('Invalid Samar batch');
  return jobs;
}

function deliverSamarMessage_(job) {
  const events = {
    login: 'تسجيل دخول ناجح إلى لوحة التحكم',
    login_failures: 'خمس محاولات دخول فاشلة خلال عشر دقائق',
    version_delete: 'حذف نسخة من سجل الموقع نهائيًا',
    history_clear: 'مسح سجل نسخ الموقع',
    media_purge: 'حذف صورة نهائيًا من مكتبة الصور',
    analytics_clear: 'مسح إحصاءات الزوار',
    site_stop: 'تفعيل وضع الصيانة وإيقاف الموقع للزوار',
    site_start: 'إلغاء وضع الصيانة وإعادة فتح الموقع'
  };
  const roles = {owner: 'المالك', editor: 'المحرّر', viewer: 'المشاهد'};
  if (!Object.prototype.hasOwnProperty.call(events, job.kind) ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(job.email) ||
      !/^[0-9a-f-]{36}$/.test(job.lease) || !/^[0-9 :\-]{19}$/.test(job.time)) {
    throw new Error('Invalid Samar alert');
  }
  const title = events[job.kind];
  const message = ['تنبيه أمان من سَمر كوفي', '', title, 'التوقيت المحلي في بغداد ' + job.time];
  if (roles[job.role]) message.push('صلاحية منفّذ العملية ' + roles[job.role]);
  message.push('', 'إذا لم تتعرّف على هذا النشاط، تواصل مع مالك الموقع وراجع الوصول إلى لوحة التحكم.',
    'لن نطلب منك كلمة مرور أو رمز تحقق عبر البريد.');
  MailApp.sendEmail({to: job.email, subject: 'سَمر كوفي | ' + title,
    body: message.join('\n'), name: 'سَمر كوفي'});
}
