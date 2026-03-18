const path = require('path');
const express = require('express');
const multer = require('multer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { parseContainer } = require('./gtm-audit/gtm-parser');
const { loadNamingRules, DEFAULT_NAMING_DOC_URL } = require('./gtm-audit/gdoc-rules');
const { runAllAudits } = require('./gtm-audit/auditors');
const { findingsToCsv } = require('./gtm-audit/csv');

const app = express();
const port = process.env.PORT || 3031;
const namingDocUrl = process.env.NAMING_DOC_URL || DEFAULT_NAMING_DOC_URL;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: false,
}));
app.use(express.json({ limit: '2mb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});

app.use('/api', apiLimiter);
app.use('/gtm-audit', express.static(path.join(__dirname, '..', 'public', 'gtm-audit')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'gtm-audit' });
});

app.post('/api/audit', upload.single('containerFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'containerFile is required.' });
    }

    const gdocUrl = namingDocUrl;

    let containerJson;
    try {
      containerJson = JSON.parse(req.file.buffer.toString('utf8'));
    } catch (err) {
      return res.status(400).json({ error: 'Uploaded file is not valid JSON.' });
    }

    const parsedContainer = parseContainer(containerJson);
    if (!parsedContainer.tags.length) {
      return res.status(400).json({ error: 'No tags found in GTM container JSON.' });
    }

    const namingRules = await loadNamingRules(gdocUrl);
    const audit = runAllAudits(parsedContainer, namingRules);
    const generatedAt = new Date().toISOString();

    return res.json({
      generatedAt,
      namingDoc: {
        sourceUrl: namingRules.sourceUrl,
        parserConfidence: namingRules.parserConfidence,
        interpretedRules: {
          regexPatterns: namingRules.rules.regexPatterns.map((regex) => regex.toString()),
          mustInclude: namingRules.rules.mustInclude,
          mustStartWith: namingRules.rules.mustStartWith,
          mustNotInclude: namingRules.rules.mustNotInclude,
          allowedPrefixes: namingRules.rules.allowedPrefixes,
          hints: namingRules.rules.hints,
        },
      },
      containerMeta: {
        accountId: parsedContainer.accountId,
        containerId: parsedContainer.containerId,
        containerName: parsedContainer.containerName,
        workspaceName: parsedContainer.workspaceName,
      },
      summary: audit.summary,
      findings: audit.findings,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Unexpected error while running audit.' });
  }
});

app.post('/api/audit/csv', upload.single('containerFile'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).send('containerFile is required.');
    }

    const gdocUrl = namingDocUrl;
    const containerJson = JSON.parse(req.file.buffer.toString('utf8'));
    const parsedContainer = parseContainer(containerJson);
    const namingRules = await loadNamingRules(gdocUrl);
    const audit = runAllAudits(parsedContainer, namingRules);

    const csv = findingsToCsv(audit);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="gtm-audit-report.csv"');
    return res.send(csv);
  } catch (err) {
    return res.status(500).send(err.message || 'Unexpected error while generating CSV.');
  }
});

app.get('/', (_req, res) => {
  res.redirect('/gtm-audit');
});

app.listen(port, () => {
  console.log(`GTM Audit web app running at http://localhost:${port}/gtm-audit`);
});
