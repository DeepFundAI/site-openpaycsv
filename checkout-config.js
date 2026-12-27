// OpenPayCSV Local v1.0.1 Free Preview configuration.
// Hard-locked to free_preview: checkoutEnabled/salesEnabled/paymentsEnabled = false, zero external network calls.
window.OPENPAYCSV_CHECKOUT_CONFIG = Object.freeze({
  productSlug: 'openpaycsv-local',
  productName: 'OpenPayCSV Local',
  version: '1.0.1',
  specVersion: 'US CMS Open Payments (42 CFR 403.900-403.914 · PY2023+ Mapping Rev 1.2 · 80/183/35 Cols)',
  mode: 'free_preview',
  launchPhase: 'free_preview',
  checkoutEnabled: false,
  salesEnabled: false,
  paymentsEnabled: false,
  checkoutUrl: '',
  domain: 'https://openpaycsv.deepfundai.com',
  supportEmail: 'support@deepfundai.com',
  copyrightNotice:
    '© 2026 DeepFundAI · Original Work. All Rights Reserved. Unauthorized mirroring, scraping, redistribution, or republication is prohibited.',
  relatedUtilities: Object.freeze([
    Object.freeze({
      slug: 'clear835-local',
      name: 'Clear835 Local',
      url: 'https://clear835.deepfundai.com/',
      summary: 'Offline HIPAA X12 835 ERA remittance advice parser, CARC/RARC denial audit & reconciliation.'
    }),
    Object.freeze({
      slug: 'claim1500-local',
      name: 'Claim1500 Local',
      url: 'https://claim1500.deepfundai.com/',
      summary: 'Offline CMS-1500 professional claim & X12 837P preflight validator with redacted audit exports.'
    })
  ]),
  plans: Object.freeze([
    Object.freeze({
      id: 'single-entity',
      name: 'Single-Entity License',
      priceUsd: 29,
      billing: 'one-time',
      checkoutUrl: '',
      anchorNote: 'One-time browser-local license vs. $2,000-$15,000+/yr Sunshine Act compliance suites.',
      summary: 'One-time offline license for one applicable manufacturer or GPO preparing annual CMS Open Payments pipe-delimited CSV submissions in browser RAM.',
      includes: Object.freeze([
        'Comma/TSV to official CMS Pipe (|) delimiter conversion without altering Windows Regional Settings',
        '10-digit NPI (80840 Luhn E-917) & 10-digit 3-segment NDC (4-4-2/5-3-2/5-4-1 E-9031) checks',
        'Automatic <=250 MB whole-row file splitting with repeated official CMS headers per chunk',
        'Zero-upload browser RAM execution (CSP connect-src none) + PII-redacted A4 Vector Audit PDF'
      ])
    }),
    Object.freeze({
      id: 'consultant-batch',
      name: 'Compliance Consultant Batch',
      priceUsd: 49,
      billing: 'one-time',
      seats: 'unlimited-entities',
      checkoutUrl: '',
      anchorNote: 'Flat one-time license for external Sunshine Act advisors & multi-entity reporting teams.',
      summary: 'Unlimited reporting entities for healthcare compliance consultants, pharma/medtech advisory teams, and fractional compliance officers managing February-March CMS filing peaks.',
      includes: Object.freeze([
        'Multi-entity offline CSV/TSV preflight across General, Research & Physician Ownership workflows',
        'Strict RFC-4180 malformed quote, misspelled header & invalid enum hard-gating before portal upload',
        'Auditable Unicode Auto-Rescue ledger + zero watermark/copyright injection into exported CMS files',
        'Full-surface PII & international phone redaction across UI findings, Audit CSV & A4 Vector PDF'
      ])
    })
  ]),
  tiers: Object.freeze([
    Object.freeze({ id: 'single-entity', name: 'Single-Entity', price: '$29', priceUsd: 29, billing: 'one-time' }),
    Object.freeze({ id: 'consultant-batch', name: 'Compliance Consultant Batch', price: '$49', priceUsd: 49, billing: 'one-time' })
  ]),
  inquiryTemplate:
    'Subject: OpenPayCSV Local v1.0.1 License Inquiry\n\nPlan Interest: [Single-Entity ($29 one-time) / Compliance Consultant Batch ($49 one-time)]\nTeam Role: [Pharma/MedTech Manufacturer / GPO / Healthcare Compliance Consultant / Legal]\nEstimated Annual Records: [e.g., 5,000-250,000 rows]\nNotes: ',
  legalDisclaimer:
    'Independent offline utility — not affiliated with, endorsed by, or operated by the U.S. Centers for Medicare & Medicaid Services (CMS) or the Department of Health and Human Services (HHS). Always verify exported pipe-delimited files against the current CMS Submission Data Mapping Document and Open Payments portal validation prior to attestation.'
});
