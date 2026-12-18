# سَمر — مزامنة قارئ التخزين والتحقق المحلي النهائي

14 ديسمبر 2026 · `feat/local-db-menu` · الأساس `0afe25c560a41f293746bfb82e4bd7eadb378c53`.

## الحالة المعتمدة

بحسب تسليم المالك للمشروع `samar-coffee` / `jiamcqbmtzjmdwocfwqj`: أدوار `samar_web` و`samar_admin` و`samar_worker` أصبحت `LOGIN` ولها كلمات مرور مستقلة في Vault. بقي `samar_migrator NOLOGIN`. أُنشئ قارئ Storage مؤكد، وسياسة `samar_published_reader` تقيده بـ`SELECT` في `samar-published` فقط. كلتا الحاويتين خاصتان. لا Owner ولا محتوى ولا وسائط مرفوعة. لم يُستعلم عن أي من ذلك عن بُعد خلال الجولة.

| الترحيل المعتمد | SHA‑256 |
|---|---|
| `20261214173402_samar_schema.sql` | `b32364c00736c2aa7348063403cf3469b8b53a9351bc06b3c0ecb535760ddcc7` |
| `20261214173426_samar_runtime_access.sql` | `b46c97854ceb93017b2afaa18b4b2baaf63209dd750294408ca63221465e0f60` |
| `20261214184614_samar_published_reader.sql` | `c8bf4750467749517b60d49ad2e99640c59c6b67b5af6c6c0e6afde16d732774` |

حُفظت نسخة مطابقة من 91 ملفاً خارج Git، وتطابقت بصمة الرقعة الواردة `eb407b06d8cbbd7f20df1e65e7775f90b7b4e3ea22f02b3a695a42fe003999ec`. نجح `git apply --check` قبل التطبيق. توجد الترحيلات الثلاثة فقط، وبايتات SQL مطابقة للبصمات السحابية. لا تُعد تشغيل أي ترحيل، ولا تُنشئ القارئ أو السياسة مجدداً، ولا تعدّل سجل الترحيلات.

## حزمة Netlify

`netlify/server/index.mjs` يرفض الإقلاع دون `CONTENT_SOURCE=db` وملف `cloud` ودور `web` أو `admin` و`PORT`. تُحمّل وحدات Node واعتماد `pg` من مدخل التطبيق. يضم `includedFiles` الملفات اللازمة للقراءات المباشرة:

| القراءة في الإنتاج | ما يُضمّن |
|---|---|
| HTML الإدارة وملفات JS/CSS، و`/admin-static/charts.js` | `admin/*.html`, `admin/*.js`, `admin/*.css` |
| `/admin-static/icons.js` من القرص | `src/icons.js` صراحةً |
| الشعار الذي يقرأه `src/render.js`، والصور والخطوط وملفات الواجهة الثابتة | `public/assets/**` |
| المحتوى والتحليلات والصيانة والوسائط المُدارة | تأتي من PostgreSQL وStorage؛ لا تُضمّن ملفات تشغيل لها |

ملفات وضع الملفات (`data/settings.json`, `data/site-status.json`, `data/backups/`, `data/analytics/`, `public/uploads/`) ليست مصادر تشغيل لوضع `cloud`. مصدر التهيئة `data/content.json` والأصول الأصلية جزء من تسليم المصدر ومحطة التهيئة؛ لا يُضمّن ملف المحتوى في Netlify. مجلد النشر الثابت لا يضم اللوحة أو المصدر، والبيانات السرية تُحقن في بيئة التشغيل. اختُبر HTTP من نسخة محلية مبنية على قائمة الملفات، وليس من حزمة بنتها منصة Netlify.

## التنفيذ لاحقاً من Windows — للمالك فقط

### 1. بيانات الاتصال والأسرار

- استخدم **Supabase Dashboard → Connect → Transaction Pooler** للمشروع المحدد. انسخ اسم المضيف الفعلي، مع قاعدة `/postgres` والمنفذ `6543`. يختلف اسم المستخدم حسب الدور: `samar_web.jiamcqbmtzjmdwocfwqj` أو `samar_admin.…` أو `samar_worker.…`. لا تستخدم عنوان Session Pooler للتطبيق.
- استخدم بيئة عملية منفصلة لكل دور. انقل إعداداته غير السرية من `config/web.env.example` أو `config/admin.env.example` أو `config/worker.env.example`. اسم المضيف ومرجع المشروع وأسماء الحاويات ليست كلمات مرور؛ قيمة `DATABASE_URL` الفعلية سرٌّ كامل. لا تضعها في وسيطة أمر أو Git أو تقرير أو محادثة.
- Vault لا يحقن كلمة المرور تلقائياً في تطبيق خارجي. استخدم حساب إدارة مخوّلاً، وعلى محطة خاصة فقط. إذا كانت آلية المؤسسة لا تسمح بنقلها إلى مخزن أسرار التشغيل دون عرضها، فدوّر الاعتماد المعني مستقبلاً عبر القناة المعتمدة. لا تمنح أدوار التطبيق حق قراءة `vault.decrypted_secrets`.
- لانتقال محلي مضبوط، يمكن أخذ سر واحد بالاسم من Vault إلى متغير PowerShell، والتقاط stdout بدلاً من طباعته. جهّز أولاً خدمة libpq محمية اسمها `samar-vault-admin` في `pg_service.conf` خارج Git، بعنوان الإدارة المباشر أو Session Pooler، ومع `sslmode=verify-full` وشهادة الجذر الموثوقة. اختر اسم المدخل من جرد **الأسماء فقط**. لا تشغّل المثال أثناء تسجيل جلسة أو تمرير المخرجات إلى ملف أو سجل. إن لم يتوفر `psql` في PATH استخدم ملف PostgreSQL `psql.exe` الموجود على المحطة.

   ```powershell
   # نفّذ لاحقاً، في جلسة مخصصة لدور واحد. لا تطبع المتغيرات.
   $vaultName = Read-Host 'اسم مدخل Vault المصرح به'
   $hostName = Read-Host 'مضيف Transaction Pooler من لوحة المشروع'
   $role = Read-Host 'الدور: web أو admin أو worker'
   if ($role -notin @('web','admin','worker') -or $hostName -notmatch '^[a-z0-9-]+\.pooler\.supabase\.com$') {
     throw 'الدور أو المضيف غير صالح'
   }
   $ref = 'jiamcqbmtzjmdwocfwqj'
   $env:CONTENT_SOURCE = 'db'
   $env:SAMAR_DB_PROFILE = 'cloud'
   $env:SAMAR_DB_ROLE = $role
   $env:SUPABASE_PROJECT_REF = $ref
   try {
     $secret = @(
       "select decrypted_secret from vault.decrypted_secrets where name = :'secret_name';" |
         psql.exe -X -qAt -W -d 'service=samar-vault-admin' -v ON_ERROR_STOP=1 -v "secret_name=$vaultName" -f -
     )
     if ($LASTEXITCODE -ne 0 -or $secret.Count -ne 1 -or !$secret[0]) { throw 'تعذّر جلب سر واحد' }
     $passwordPart = [Uri]::EscapeDataString($secret[0])
     $env:DATABASE_URL = "postgresql://samar_$role.${ref}:${passwordPart}@${hostName}:6543/postgres"
   } finally {
     Remove-Variable secret,passwordPart -ErrorAction SilentlyContinue
   }
   ```

   كلمة مرور PostgreSQL التي يمنحها المالك للأداة تدخل في ذاكرة العملية وعملياتها التابعة. أغلق الجلسة أو أزل `Env:DATABASE_URL` والأسرار الأخرى فور الانتهاء. لا تستخدم `Get-ChildItem Env:` أو `Write-Host` لتشخيصها. لا تستدعِ الأداة باستخدام اعتماد الإدارة الذي يقرأ Vault؛ جهّز الاتصال الثاني باستخدام ناتج الدور وحده.

- TLS في تطبيق Node يتحقق من السلسلة واسم مضيف Pooler دائماً. إذا كان فريق التشغيل يحتاج CA موثوقاً صريحاً، استخدم `$env:PGSSLROOTCERT_PEM = Get-Content -Raw -LiteralPath '<trusted-ca.pem>'`؛ لا تضف `sslmode` إلى URI التطبيق أو تعطل تحقق الشهادة. تجنّب `PGOPTIONS`، واستخدم معاملات مقيّدة و`SET LOCAL` المتاحين في المشروع.
- اعتمادات Storage: لـ`web` المفتاح `SUPABASE_PUBLISHABLE_KEY` وبريد القارئ الحالي وكلمة مروره فقط؛ لـ`admin` و`worker` مفتاحا `SUPABASE_SECRET_KEY` منفصلان على الخادم، مع إعداد المعاينة حسب أمثلة البيئة. لا تستخدم مفتاحاً إدارياً في `web`. أدخل الأسرار عبر مدير الأسرار أو `Read-Host -AsSecureString` مع تحويلها داخل العملية عند الحاجة، ثم امسح المتغيرات وأغلق الجلسة. خزّنها للخدمتين على Netlify منفصلتين في إعدادات وقت التشغيل؛ لا تشارك إعدادات الإنتاج مع سياق المعاينة أو البناء. العامل عملية مستقلة كما في [دليل التشغيل](cloud-runtime-ar.md).

### 2. اختبر كل دور قبل بدء التهيئة

أدخل `SAMAR_EXPECTED_INSTANCE_ID` من جرد `samar.db_meta` الذي يجريه المالك بصلاحية قراءة. في كل جلسة دور منفصلة نفّذ، بعد تفويض الاتصال الحقيقي فقط:

```powershell
$env:SAMAR_EXPECTED_INSTANCE_ID = Read-Host 'معرّف قاعدة سَمر المعتمد'
node scripts/check-runtime-db.js --cloud-read-only
if ($LASTEXITCODE -ne 0) { throw 'فشل فحص اتصال الدور' }
```

الأداة تعمل في معاملة PostgreSQL للقراءة فقط، وتثبت دور الجلسة وغياب صلاحياته المرتفعة وتطابق هوية القاعدة. المتوقع قبل التهيئة: `web` و`admin` يعيدان `revision:"0"`، و`worker` يعيد `pending:false`. لا تحمل الأداة أي اعتماد Storage ولا تطبع URI أو البريد أو كلمة المرور. نجاحها لا يثبت صلاحية API Storage.

### 3. أنشئ المالك واعتمد المصدر مرة واحدة

1. أكد من الجرد أن `samar` بلا مستخدمين أو محتوى وأن الحاويتين كما سُلّمتا. راجع نسخة رجوع موثقة وفق [دليل التشغيل](cloud-runtime-ar.md#النسخ-الاحتياطي-والرجوع). جهّز `admin` فقط على محطة المالك، مع إعداد Storage الصحيح.
2. يطبع `node scripts/bootstrap-cloud.js --describe-source` بصمة المحتوى الأصلية دون اتصال. طابقها مع `d91c58b7c2834b13df5bd6243779965105c855a264bb72de8b7e8b369b35f0ca` قبل اعتمادها؛ لا تستورد محتوى أو حسابات تجربة. اضبط `SAMAR_BOOTSTRAP_INSTANCE_ID` و`SAMAR_BOOTSTRAP_SOURCE_SHA256` و`SAMAR_BOOTSTRAP_OWNER_EMAIL` و`SAMAR_BOOTSTRAP_OWNER_PASSWORD` طبقاً للمثال، ولا تحفظها في المشروع.
3. من جلسة الإدارة المخوّلة بالمنح فقط، ومع عدم بدء أي خدمات، امنح الأذون المؤقتة التي يحتاجها `samar_admin`:

   ```sql
   BEGIN;
   GRANT INSERT (email,password_hash,display_name,role) ON samar.app_users TO samar_admin;
   GRANT SELECT (id) ON samar.audit_log TO samar_admin;
   COMMIT;
   ```

4. في جلسة `samar_admin` المعزولة نفّذ `node scripts/bootstrap-cloud.js --initialize`. ينشئ الأداة المالك بمصادقة Samar (scrypt) والإصدار الأول وإيصال العملية ضمن معاملة واحدة، ويتحقق من البصمة قبل الالتزام. عند ضياع الرد أعد الأمر بالمدخلات نفسها قبل تشغيل الخوادم. نجاح `replay:true` يثبت أن العملية السابقة سُجّلت؛ رفض قاعدة مأهولة لا يُعالج بالمسح.
5. قبل تشغيل أي خدمة، اسحب الأذون المؤقتة من جلسة إدارة المنح:

   ```sql
   BEGIN;
   REVOKE INSERT (email,password_hash,display_name,role) ON samar.app_users FROM samar_admin;
   REVOKE SELECT (id) ON samar.audit_log FROM samar_admin;
   COMMIT;
   ```

6. تحقق بحساب القراءة المناسب من Owner واحد ونسخة واحدة ومؤشر `revision=1` وبصمة النسخة والإيصال المكتمل. أعد فحص الأدوار واقرأ `revision:"1"` من الموقع واللوحة (أداة الاتصال لا تُقلع الموقع)، وتحقق من سحب منح التهيئة. لاحقاً، وبعد موافقة منفصلة، اختبر قبول النطاقين واتصال TLS وStorage/CORS، وتحقق من أن القارئ يقرأ المنشور فقط وأن المجهول والمستخدم الآخر لا يقرؤونه. راجع استحقاق الخطة المجانية والحدود الفعلية قبل نشر أي شيء أو جدولة العامل.

## حدود هذه الجولة

الاختبار استخدم PostgreSQL 17 محلياً ونموذجاً صغيراً لـAuth وStorage. طبّق SQL الأصلي على الجداول الاصطناعية، ولا يثبت ذلك REST/JWT أو CORS أو سياسات المنصة الحية. لم يُختبر مزوّد الاستضافة أو TLS/Pooler الفعلي، ولم تُقرأ أسرار Vault، ولم يُنشأ Owner حقيقي أو تُرفع صور أو محتوى أو يُستخدم `samar_local`.

| المجموعة / ملف الدليل | مُنفّذ | ناجح | فاشل | متخطى |
|---|---:|---:|---:|---:|
| الترحيلات الثلاثة وسجلها، قارئ Storage، حزمة الملفات، الأدوار والتهيئة — `migration-runtime.txt` | 20 | 20 | 0 | 0 |
| المنفّذ المحدود للترحيلين الأولين وسجل الترحيل — `limited-migrations.txt` | 6 | 6 | 0 | 0 |
| حواجز الاتصال ومحاكاة REST وحماية البيانات — `hardening.txt` | 20 | 20 | 0 | 0 |
| الجاهزية والخصوصية والرفع والنسخ والاستعادة — `readiness.txt` | 15 | 15 | 0 | 0 |
| **الإجمالي المحلي دون تكرار** | **61** | **61** | **0** | **0** |

اختُبر منع INSERT/UPDATE/DELETE حتى عند إعطاء `authenticated` منح كتابة عامة في النموذج المحلي، وإقصاء صفوف المسودات والسلة والمستخدمين الآخرين. نجحت التهيئة الذرية وإعادة الإيصال بعد فقد الرد، ونجح فحص الاتصال للقراءة فقط قبل وجود المحتوى لكل دور. فُحصت صياغة PowerShell ورُمّزت كلمة مرور اصطناعية في URI، دون تشغيل مثال Vault. تطابق 21 من ملفات اللوحة والتصميم والأصول مع النسخة السابقة بالبايت. أدلة تطبيق الرقعة ومطابقة المصدر في `evidence/patch-verification.txt`، وبصمات الملفات في `SHA256SUMS.txt`.
