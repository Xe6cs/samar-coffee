/* Public site status: running or stopped for maintenance.
   In database mode the status lives in its own row/table and has a revision
   that is completely independent from content and draft revisions. Mutations
   use the shared operation ledger, so a retried request with the same
   operationId returns the stored result instead of applying the change twice.
   In file mode the same shape is kept in data/site-status.json; that mode has
   no roles and no crash-safe operation ledger (documented in the report). */
'use strict';

const fs = require('fs');
const path = require('path');
const db = require('./db');
const { beginOperation, completeOperation, audit } = require('./content-store');

const MAX_MESSAGE = 300;
const DEFAULT_MESSAGE = 'الموقع تحت الصيانة مؤقتاً. نعتذر عن الإزعاج، وسنعود للعمل في أقرب وقت.';
const FILE_UPDATED_BY = 'لوحة التحكم (وضع الملفات)';

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeMessage(action, value) {
  if (action === 'start') return null;
  const text = String(value == null ? '' : value).trim();
  if (text.length > MAX_MESSAGE) {
    throw db.httpError(400, 'message_too_long', 'رسالة الصيانة يجب ألا تتجاوز ' + MAX_MESSAGE + ' حرفاً');
  }
  return text || null;
}

function normalizeAction(action) {
  if (action !== 'stop' && action !== 'start') {
    throw db.httpError(400, 'invalid_status_action', 'الإجراء يجب أن يكون stop أو start');
  }
  return action;
}

function requireRevision(value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw db.httpError(400, 'invalid_status_revision', 'expectedRevision مطلوب ويجب أن يكون رقماً صحيحاً');
  }
  return revision;
}

function publicView(row) {
  const message = row && row.message ? String(row.message) : '';
  return {
    status: row && row.status === 'stopped' ? 'stopped' : 'running',
    message,
    effectiveMessage: message || DEFAULT_MESSAGE,
    defaultMessage: DEFAULT_MESSAGE,
    revision: row ? Number(row.revision) : 0,
    updatedAt: row ? row.updated_at || null : null,
    updatedBy: row ? String(row.updated_by_name || '') : '',
    updatedById: row && row.updated_by ? String(row.updated_by) : null,
    maxMessage: MAX_MESSAGE
  };
}

function statusConflict(current, expected) {
  const view = publicView(current);
  return {
    error: 'تغيّرت حالة الموقع من جلسة أخرى. راجع الحالة الحالية ثم أعد المحاولة.',
    code: 'status_conflict',
    expectedRevision: expected,
    currentRevision: view.revision,
    currentStatus: view.status,
    currentMessage: view.message,
    updatedAt: view.updatedAt,
    updatedBy: view.updatedBy
  };
}

function createSiteStatus(options) {
  const opts = options || {};
  const dbMode = !!opts.dbMode;
  const file = opts.file ? path.resolve(opts.file) : null;

  function defaultFileState() {
    return { status: 'running', message: null, revision: 0, updatedAt: null, updatedBy: null };
  }

  function readFileState() {
    if (!file) throw db.httpError(503, 'status_file_missing', 'ملف حالة الموقع غير مهيأ');
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!isObject(parsed) || (parsed.status !== 'running' && parsed.status !== 'stopped')) {
        throw new Error('shape');
      }
      return {
        status: parsed.status,
        message: parsed.message ? String(parsed.message).slice(0, MAX_MESSAGE) : null,
        revision: Number.isSafeInteger(Number(parsed.revision)) && Number(parsed.revision) >= 0 ? Number(parsed.revision) : 0,
        updatedAt: parsed.updatedAt || null,
        updatedBy: parsed.updatedBy ? String(parsed.updatedBy) : null
      };
    } catch (e) {
      if (e.code === 'ENOENT') {
        // A first read must not require write access to the data folder.
        return defaultFileState();
      }
      // A corrupt file must never silently publish the menu content.
      throw db.httpError(503, 'status_file_invalid', 'تعذّر قراءة حالة الموقع');
    }
  }

  function writeFileState(next) {
    const tmp = file + '.' + process.pid + '.tmp';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, file);
  }

  function fileViewFrom(state) {
    return publicView({
      status: state.status,
      message: state.message,
      revision: state.revision,
      updated_at: state.updatedAt,
      updated_by_name: state.updatedBy,
      updated_by: null
    });
  }

  async function get(publicOnly = false) {
    // Always read the file so external edits and corruption are visible
    // immediately; the file is tiny and file mode is the fallback path.
    if (!dbMode) return fileViewFrom(readFileState());
    const r = await db.query(publicOnly
      ? 'select status, message, revision, updated_at from site_status where id = 1'
      :
      `select st.status, st.message, st.revision, st.updated_at, st.updated_by,
              coalesce(nullif(u.display_name, ''), u.email, '') as updated_by_name
         from site_status st
         left join app_users u on u.id = st.updated_by
        where st.id = 1`
    );
    if (!r.rowCount) {
      throw db.httpError(503, 'status_missing', 'حالة الموقع غير مهيأة بعد');
    }
    return publicView(r.rows[0]);
  }

  async function set(input) {
    const action = normalizeAction(input && input.action);
    const expected = requireRevision(input && input.expectedRevision);
    const message = normalizeMessage(action, input && input.message);

    if (!dbMode) {
      const current = readFileState();
      if (current.revision !== expected) {
        return {
          httpStatus: 409,
          body: statusConflict({
            status: current.status,
            message: current.message,
            revision: current.revision,
            updated_at: current.updatedAt,
            updated_by_name: current.updatedBy,
            updated_by: null
          }, expected)
        };
      }
      const next = {
        status: action === 'stop' ? 'stopped' : 'running',
        message,
        revision: expected + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: FILE_UPDATED_BY
      };
      writeFileState(next);
      return {
        httpStatus: 200,
        body: Object.assign({ ok: true, operationId: input && input.operationId }, fileViewFrom(next), { mode: 'file' })
      };
    }

    const operationType = action === 'stop' ? 'site_stop' : 'site_start';
    const outcome = await db.withTransaction(async client => {
      const replay = await beginOperation(client, {
        operationId: input.operationId,
        operationType,
        requestHash: input.requestHash,
        userId: input.userId
      });
      if (replay) return replay;

      const locked = await client.query('select * from site_status where id = 1 for update');
      if (!locked.rowCount) {
        throw db.httpError(503, 'status_missing', 'حالة الموقع غير مهيأة بعد');
      }
      const current = locked.rows[0];
      if (Number(current.revision) !== expected) {
        const body = statusConflict(current, expected);
        await completeOperation(client, { operationId: input.operationId, status: 409, body });
        return { httpStatus: 409, body };
      }

      const updated = await client.query(
        `update site_status
            set status = $1, message = $2, revision = revision + 1,
                updated_by = $3, updated_at = now()
          where id = 1
          returning revision, updated_at`,
        [action === 'stop' ? 'stopped' : 'running', message, input.userId || null]
      );

      const view = await client.query(
        `select st.status, st.message, st.revision, st.updated_at, st.updated_by,
                coalesce(nullif(u.display_name, ''), u.email, '') as updated_by_name
           from site_status st
           left join app_users u on u.id = st.updated_by
          where st.id = 1`
      );
      const body = Object.assign({ ok: true, operationId: input.operationId }, publicView(view.rows[0]), { mode: 'db' });
      await audit(client, {
        userId: input.userId,
        action: operationType,
        entityType: 'site_status',
        entityId: '1',
        operationId: input.operationId,
        detail: {
          previousStatus: current.status,
          previousRevision: Number(current.revision),
          status: body.status,
          revision: body.revision,
          hadMessage: !!body.message
        }
      });
      await completeOperation(client, { operationId: input.operationId, status: 200, body });
      return { httpStatus: 200, body };
    });
    return outcome;
  }

  return { get, set, maxMessage: MAX_MESSAGE, defaultMessage: DEFAULT_MESSAGE };
}

module.exports = {
  createSiteStatus,
  publicView,
  MAX_MESSAGE,
  DEFAULT_MESSAGE
};
