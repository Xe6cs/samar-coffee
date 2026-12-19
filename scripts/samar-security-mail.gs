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
      ScriptApp.newTrigger('sendSamarAlerts').timeBased().everyMinutes(1).create();
    }
    console.log('Samar SHA-256: ' + digest);
  } finally {
    lock.releaseLock();
  }
}

// Private Apps Script only. Replace these two installation placeholders there,
// never commit installation values. No public doGet or doPost is required.
const ownerAddress = '__SAMAR_OWNER__';
const publicApiKey = '__SUPABASE_PUBLISHABLE__';
const probeUrl = 'https://jiamcqbmtzjmdwocfwqj.supabase.co/rest/v1/rpc/samar_mail_status';

function prepareSamarProbe() {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const props = PropertiesService.getScriptProperties();
    if (!props.getProperty('mailKey')) throw new Error('Pair the mailer first.');
    let token = props.getProperty('probeKey');
    if (!token) {
      token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
      props.setProperty('probeKey', token);
    }
    console.log('Probe SHA-256: ' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)
      .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''));
  } finally {
    lock.releaseLock();
  }
}

function verifySamarProbe() {
  const props = PropertiesService.getScriptProperties();
  const stats = probeSamar_(props.getProperty('probeKey'));
  if (!stats.ready) throw new Error('Database not ready');
  console.log('Authenticated database probe OK');
}

function probeSamar_(token) {
  const response = UrlFetchApp.fetch(probeUrl, {
    method: 'post', payload: '{}', contentType: 'application/json',
    headers: {apikey: publicApiKey, 'x-samar-probe': token},
    followRedirects: false, validateHttpsCertificates: true, muteHttpExceptions: true, timeoutSeconds: 8
  });
  if (response.getResponseCode() !== 200) throw new Error('Database probe unavailable');
  const obj = JSON.parse(response.getContentText());
  if (!obj || typeof obj.ready !== 'boolean' || typeof obj.pending !== 'boolean' ||
      typeof obj.boot !== 'string' ||
      !['deadlock','checksum','fatal','killed','rollback'].every(k=>Number.isSafeInteger(obj[k]) && obj[k]>=0)) {
    throw new Error('Invalid database probe');
  }
  return obj;
}

function ownerNotice_(title, detail) {
  if (MailApp.getRemainingDailyQuota() < 1) return false;
  try {
    MailApp.sendEmail({to:ownerAddress, name:'سَمر كوفي', subject:'سَمر كوفي | ' + title,
      body:[title, '', detail, '', 'توقيت بغداد ' + Utilities.formatDate(new Date(),'Asia/Baghdad','yyyy-MM-dd HH:mm:ss'),
            'إشعار متابعة خاص بمالك سَمر.'].join('\n')});
    return true;
  } catch (_) { return false; }
}

// No credentials, messages or recipients are cached here. Send only the
// transition to an incident and the eventual recovery. Retry unsent notices.
function updateIncident_(state, issue, now) {
  if (!issue) {
    if (!state.reported || ownerNotice_('عودة الاتصال بقاعدة بيانات سَمر',
        'نجح فحص القاعدة عبر Supabase وعاد الاتصال عبر لوحة سَمر.')) {
      delete state.reported;
      delete state.since;
    }
    return;
  }
  if (!state.since) state.since = now;
  if (state.reported) return;
  const messages = {
    probe: 'تعذّر فحص Supabase مباشرة، لكن اتصال لوحة سَمر بالقاعدة يعمل. راجع إعدادات الفحص.',
    app: 'قاعدة البيانات تستجيب للفحص المباشر. تعذّر الوصول عبر لوحة سَمر. قد تكون المشكلة في الاتصال أو الاستضافة أو التخزين.',
    db: 'أبلغت لوحة سَمر عن خطأ اتصال بقاعدة البيانات أو تعذّر التحقق من حالة الموقع داخل القاعدة.',
    both: 'تعذّر الوصول عبر Supabase ولوحة سَمر. قد تكون القاعدة متوقفة أو توجد مشكلة اتصال.',
    auth: 'رفضت لوحة سَمر اعتماد الإشعارات. راجع ربط خدمة البريد.'
  };
  if (ownerNotice_(issue==='auth' ? 'تعذّر ربط الإشعارات' : 'مشكلة في فحص قاعدة بيانات سَمر',messages[issue])) state.reported=true;
}

function databaseSignals_(state, stats, now) {
  const last=state.snapshot;
  const names={deadlock:'تعارضات أقفال',fatal:'جلسات انتهت بخطأ جسيم',killed:'جلسات أُنهيت قسراً',
    checksum:'أخطاء سلامة البيانات',rollback:'معاملات تم التراجع عنها'};
  const changes=state.changes || {};
  if (last) {
    if (last.boot!==stats.boot) changes.restart=(changes.restart||0)+1;
    if (last.reset===stats.reset) for (const k of Object.keys(names)) {
      const delta=stats[k]-last[k];
      if (delta>0) changes[k]=(changes[k]||0)+delta;
    }
  }
  state.snapshot=stats;
  state.changes=changes;
  const keys=Object.keys(changes);
  if (!keys.length) return;
  const rollbackOnly=keys.every(k=>k==='rollback');
  if (now < (rollbackOnly ? state.nextRollback : state.nextFault)) return;
  const lines=keys.map(k=> (k==='restart'?'إعادة تشغيل القاعدة':names[k])+' — '+changes[k]);
  if (changes.rollback) lines.push('قد يكون التراجع مقصوداً، ولا يدل وحده على توقّف الموقع.');
  if (ownerNotice_('مؤشرات قاعدة بيانات سَمر',lines.join('\n'))) {
    state.changes={};
    state.nextRollback=now+30*60000;
    if (!rollbackOnly) state.nextFault=now+10*60000;
  }
}

function pollSamar_(props, state, now) {
  const token=props.getProperty('probeKey');
  if (!token || props.getProperty('probeEnabled')!=='yes') return deliverQueue_(props);
  let stats;
  try { stats=probeSamar_(token); }
  catch (_) {
    // Recheck a first failure independently before reporting an outage.
    if (!state.since) try { stats=probeSamar_(token); } catch (_) {}
  }
  const needApp = !stats || !stats.ready || stats.pending || props.getProperty('receipts') ||
    state.since || !state.lastApp || now-state.lastApp>=5*60000;
  let issue = !stats ? 'probe' : !stats.ready ? 'db' : '';
  if (needApp) {
    try {
      deliverQueue_(props);
      state.lastApp=now;
    } catch (err) {
      if (err.message==='delivery') throw err;
      issue = err.message==='auth' ? 'auth' : err.message==='db' ? 'db' : stats?.ready ? 'app' : 'both';
    }
  }
  updateIncident_(state,issue,now);
  if (stats) databaseSignals_(state,stats,now);
}

function enableSamarProbe() {
  verifySamarProbe();
  const props=PropertiesService.getScriptProperties();
  props.setProperty('probeEnabled','yes');
  sendSamarAlerts();
  if (!JSON.parse(props.getProperty('healthState') || '{}').snapshot) throw new Error('No verified sample');
  console.log('Samar polling active');
}

function sendSamarAlerts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  const started=Date.now();
  try {
    const props=PropertiesService.getScriptProperties();
    const state=JSON.parse(props.getProperty('healthState')||'{}');
    if (state.nextPoll && started<state.nextPoll) return;
    try { pollSamar_(props,state,started); }
    finally {
      // Slow probes and prolonged incidents back off within the free runtime.
      const elapsed=Date.now()-started;
      state.mean=state.mean===undefined?Math.min(elapsed,2200):0.85*state.mean+0.15*elapsed;
      const gap=state.since?2:Math.min(5,Math.max(1,Math.ceil(state.mean/2400)));
      state.nextPoll=started+(gap-1)*60000+(gap>1?20000:0);
      props.setProperty('healthState',JSON.stringify(state));
    }
  } finally { lock.releaseLock(); }
}

function deliverQueue_(props) {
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
    if (failed) throw new Error('delivery');
}

function fetchSamarBatch_(key, receipts, capacity) {
  const response = UrlFetchApp.fetch('https://samar-management.netlify.app/api/auth/security-mail', {
    method: 'post', contentType: 'application/json', followRedirects: false,
    validateHttpsCertificates: true, muteHttpExceptions: true, timeoutSeconds: 12,
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({receipts: receipts, capacity: capacity})
  });
  if (response.getResponseCode() === 401) throw new Error('auth');
  if (response.getResponseCode() === 503 && /"code"\s*:\s*"db_unavailable"/.test(response.getContentText())) throw new Error('db');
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
