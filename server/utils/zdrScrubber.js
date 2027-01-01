/**
 * Best-Effort Text PHI Redaction Utility
 * (Safe Harbor-inspired pattern scrubber; not HIPAA-certified and does not scrub images prior to OCR)
 *
 * Programmatically screens and sanitizes clinical text inputs to detect, mask,
 * and redact common identifiers inspired by the 18 Safe Harbor categories
 * plus Indian ABHA / phone patterns before text payloads exit to external AI APIs.
 *
 * Reference (non-certification): 45 CFR § 164.514(b)(2) - Safe Harbor Method
 */
class ZDPHIScrubber {
  constructor() {
    const monthNames =
      '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

    // Compiled Regular Expressions for Safe Harbor-inspired & ABDM-style Identifier Patterns
    this.patterns = {
      // 1. URLs (run FIRST so query params / paths with numbers aren't partially masked)
      url: /https?:\/\/(?:www\.)?[-a-zA-Z0-9@:%._+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b(?:[-a-zA-Z0-9()@:%_+.~#?&//=]*)/gi,

      // 2. Email Addresses
      email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,

      // 3. ABHA (Ayushman Bharat Health Account) IDs
      abha: /\b(?:abha(?:\s*(?:id|no\.?|number|#))?\s*[:#-]?\s*)?\d{2}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4}\b|\b(?:abha(?:\s*(?:id|no\.?|number|#))?\s*[:#-]?\s*)\d{14}\b/gi,

      // 4. Fax Numbers (before phone so fax label is preserved/replaced cleanly)
      fax: /\b(?:fax|facsimile|faxes)\s*:\s*(?:\+?\d{1,3}[-.\s]?)?(?:\(\d{3}\)[-.\s]?|\d{3,5}[-.\s]?)\d{3,5}[-.\s]?\d{4,5}\b/gi,

      // 5. Phone Numbers (US, International, Indian +91 / 10-digit mobile with separators or label)
      phone: /(?:\+91[-.\s]?(?:\d{5}[-.\s]?\d{5}|\d{10})\b)|(?:\+\d{1,3}[-.\s]?(?:\(\d{2,4}\)[-.\s]?|\d{2,5}[-.\s]?)\d{3,5}[-.\s]?\d{4,5}\b)|(?:\(\d{3}\)[-.\s]?\d{3}[-.\s]?\d{4}\b)|(?:\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b)|(?:\b[6-9]\d{4}[-.\s]\d{5}\b)|(?:\b(?:tel|telephone|phone|ph|mobile|mob|call|contact)\s*[:#-]?\s*(?:\+?\d{1,3}[-.\s]?)?(?:\(\d{3}\)[-.\s]?|\d{3,5}[-.\s]?)\d{3,5}[-.\s]?\d{4,5}\b)/gi,

      // 6. Social Security Numbers (SSN) - dashed/dotted or explicitly labeled
      ssn: /\b\d{3}[-.]\d{2}[-.]\d{4}\b|\b(?:ssn|social security(?:\s+number)?)\s*:\s*(?:\d{3}[-.\s]?\d{2}[-.\s]?\d{4}|\d{9})\b/gi,

      // 7. Medical Record Numbers (MRN)
      mrn: /\b(?:mrn|medical record number|record id|patient id|pid|mrn#|mr#)\s*:\s*[a-z0-9-]{4,20}\b/gi,

      // 8. IP Addresses (IPv4 and IPv6)
      ip: /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g,
      ipv6: /\b(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\b/g,

      // 9. Dates - MM/DD/YYYY, DD/MM/YYYY, YYYY-MM-DD, Month DD YYYY, DD Month YYYY
      date: new RegExp(
        `\\b(?:(?:0?[1-9]|[12]\\d|3[01])[-/](?:0?[1-9]|1[0-2])|(?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\\d|3[01]))[-/](?:19\\d{2}|20\\d{2}|\\d{2})\\b` +
        `|\\b${monthNames}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,|\\s)+\\d{4}\\b` +
        `|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${monthNames}(?:,|\\s)+\\d{4}\\b`,
        'gi'
      ),
      isoDate: /\b(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])\b/g,

      // 10. Ages > 89 (Safe Harbor-inspired aggregation of ages 90+)
      ageOver89: /\b(?:(?:age(?:d)?\s*[:#-]?\s*)(?:9\d|1[0-2]\d)|(?:9\d|1[0-2]\d)[-\s]?(?:years?[-\s]?old|yrs?[-\s]?old|y\/o|yo))\b/gi,

      // 11. Street Addresses & Micro-locations (US and Indian street formats)
      streetAddress: /\b\d{1,5}(?:[/-]\d{1,4})?\s+(?:[A-Za-z0-9.]+\s+){1,4}(?:street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|lane|ln\.?|drive|dr\.?|court|ct\.?|terrace|parkway|pkwy\.?|highway|hwy\.?|nagar|colony|marg|circle|cir\.?|plaza|square)\b(?:\s*,?\s*(?:apt|apartment|suite|ste|unit|floor|fl|flat|#)\.?\s*[A-Za-z0-9-]+)?|\b(?:plot|flat|house|door)\s*(?:no\.?|#)?\s*\d+[A-Za-z0-9/-]*(?:\s*,\s*sector[-\s]+\d+[A-Za-z]?)?\b|\bsector[-\s]+\d{1,3}\b/gi,

      // 12. Zip / PIN Codes (only labeled ZIP/PIN, ZIP+4, or US State + 5-digit ZIP; never bare dosage like "50000 IU")
      zipCode: /\b(?:zip(?:\s*code)?|postal(?:\s*code)?|pin(?:\s*code)?)\s*[:#-]?\s*\d{5,6}(?:-\d{4})?\b|\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+\d{5}(?:-\d{4})?\b|\b\d{5}-\d{4}\b(?!\s*(?:IU|mg|mcg|ug|ml|mL|L|g|kg|kcal|cal|steps|units)\b)/g,

      // 13. Labeled Vehicle / License Plate / VIN Identifiers
      licensePlate: /\b(?:license\s*plate|plate\s*(?:no\.?|number|#)|vehicle\s*(?:id|no\.?|number)|vin)\s*:\s*[A-Z0-9-]{5,17}\b/gi,

      // 14. Device IDs / Serial Numbers
      serialNumber: /\b(?:serial|sn|imei|uuid|mac|device id)\s*:\s*[a-f0-9-]{8,36}\b/gi,

      // 15. Health Plan Beneficiary Numbers
      healthPlan: /\b(?:health plan|insurance policy|policy number|insurance id|member id|subscriber id)\s*:\s*[a-z0-9-]{6,25}\b/gi,

      // 16. Account Numbers
      accountNumber: /\b(?:account number|acct num|acct|iban|swift|routing number)\s*:\s*[0-9a-z-]{8,30}\b/gi,

      // 17. Certificate / License Numbers (DEA, NPI, State License)
      certificate: /\b(?:license|cert|certificate|dea|npi|state license|provider id|upin)\s*:\s*[a-z0-9-]{5,25}\b/gi,

      // 18. Biometric Identifiers
      biometric: /\b(?:fingerprint|retina scan|voice print|biometric|dna profile|genetic marker)\s*:\s*\w+/gi,

      // 19. Full Face Photographs / Comparable Images
      facePhoto: /\b(?:face photo|facial image|photograph|headshot|profile pic)\s*:\s*\w+/gi,

      // 20. Unique identifying numbers / accession codes
      uniqueCode: /\b(?:unique id|tracking number|case number|accession number|specimen id)\s*:\s*[a-z0-9-]{5,30}\b/gi,
    };

    // Context-aware Name Recognition Patterns (preserves title/label, redacts full name without leaking first name)
    this.namePatterns = [
      // Title + Capitalized Name(s), e.g., "Dr. John Smith", "Mr. Peter A. Parker", "Mrs. Jane Doe"
      /\b(Mr\.?|Mrs\.?|Ms\.?|Mx\.?|Dr\.?|Prof\.?)\s+([A-Z][a-z'’-]{1,}(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'’-]{1,}){0,2})\b/g,
      // Lowercase honorific + 2+ name tokens, e.g., "mr. john smith"
      /\b(mr\.?|mrs\.?|ms\.?|mx\.?|prof\.?)\s+([a-z]{2,}\s+[a-z]{2,}(?:\s+[a-z]{2,})?)\b/g,
      // Explicit label with colon + Name(s), e.g., "Patient: John Doe", "Physician: Jane Smith"
      /\b(patient(?:\s+name)?|full\s+name|subject|physician|doctor|nurse|provider|clinician|guardian|mother|father|spouse)\s*:\s*([A-Za-z][a-zA-Z'’-]{1,}(?:\s+[A-Za-z]\.?)?(?:\s+[A-Za-z][a-zA-Z'’-]{1,}){0,2})/gi,
      // Role without colon + Capitalized Name(s), e.g., "Patient John Doe"
      /\b(Patient|Subject|Physician|Doctor|Nurse|Provider|Clinician)\s+([A-Z][a-z'’-]{1,}(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'’-]{1,}){0,2})\b/g,
      // Clear narrative full-name context
      /\b(My name is|my name is|Name is|name is|Signed by|signed by|Referred by|referred by|Attended by|attended by)\s+([A-Z][a-z'’-]{1,}(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'’-]{1,}){0,2})\b/g,
    ];

    // Whole-word allowlist of medical & non-name clinical descriptors (never matched as substrings!)
    this.nonNameAllowlist = new Set([
      'covid', 'covid-19', 'sars-cov-2', 'coronavirus',
      'diabetes', 'hypertension', 'cancer', 'asthma', 'obesity',
      'ibuprofen', 'acetaminophen', 'aspirin', 'metformin', 'paracetamol', 'insulin',
      'vitamin', 'deficiency', 'disease', 'syndrome', 'disorder', 'therapy',
      'hospital', 'clinic', 'pharmacy', 'laboratory', 'emergency',
      'hipaa', 'gdpr', 'phi', 'pii', 'emr', 'ehr', 'abha',
      'presents', 'reports', 'complains', 'denies', 'stable', 'normal',
      'positive', 'negative', 'unknown', 'none', 'male', 'female', 'adult',
      'prescribed', 'recommended', 'advised', 'ordered', 'diagnosed', 'treated',
      'clinical', 'medical', 'health', 'chronic', 'acute', 'type'
    ]);
  }

  /**
   * Check whether a captured name span consists purely of clinical/allowlist terms
   */
  _isAllowlistedNameSpan(nameText) {
    const tokens = nameText
      .trim()
      .split(/\s+/)
      .map(t => t.replace(/[.,:;!?]+$/, '').toLowerCase())
      .filter(Boolean);
    if (tokens.length === 0) return true;
    return tokens.every(token => this.nonNameAllowlist.has(token));
  }

  /**
   * Main scrub method to mask PHI
   * @param {string} text - Raw clinical diagnostic input
   * @returns {string} - Redacted text string (best-effort pattern scrubbing; not HIPAA-certified)
   */
  scrub(text) {
    if (!text || typeof text !== 'string') return '';

    let scrubbedText = text;

    // Reset all regex lastIndex values before running replacements
    for (const pattern of Object.values(this.patterns)) {
      pattern.lastIndex = 0;
    }

    // A. Run URL & email first so query params / identifiers inside URLs aren't partially leaked
    scrubbedText = scrubbedText.replace(this.patterns.url, '[REDACTED_URL]');
    scrubbedText = scrubbedText.replace(this.patterns.email, '[REDACTED_EMAIL]');

    // B. Redact structured numeric and device identifiers
    scrubbedText = scrubbedText.replace(this.patterns.abha, '[REDACTED_ABHA]');
    scrubbedText = scrubbedText.replace(this.patterns.fax, '[REDACTED_FAX]');
    scrubbedText = scrubbedText.replace(this.patterns.phone, '[REDACTED_PHONE]');
    scrubbedText = scrubbedText.replace(this.patterns.ssn, '[REDACTED_SSN]');
    scrubbedText = scrubbedText.replace(this.patterns.ip, '[REDACTED_IP]');
    scrubbedText = scrubbedText.replace(this.patterns.ipv6, '[REDACTED_IP]');
    scrubbedText = scrubbedText.replace(this.patterns.mrn, '[REDACTED_MRN]');
    scrubbedText = scrubbedText.replace(this.patterns.healthPlan, '[REDACTED_HEALTH_PLAN]');
    scrubbedText = scrubbedText.replace(this.patterns.accountNumber, '[REDACTED_ACCOUNT]');
    scrubbedText = scrubbedText.replace(this.patterns.certificate, '[REDACTED_LICENSE]');
    scrubbedText = scrubbedText.replace(this.patterns.licensePlate, '[REDACTED_VEHICLE]');
    scrubbedText = scrubbedText.replace(this.patterns.serialNumber, '[REDACTED_SERIAL]');
    scrubbedText = scrubbedText.replace(this.patterns.biometric, '[REDACTED_BIOMETRIC]');
    scrubbedText = scrubbedText.replace(this.patterns.facePhoto, '[REDACTED_IMAGE]');
    scrubbedText = scrubbedText.replace(this.patterns.uniqueCode, '[REDACTED_CODE]');

    // C. Dates & Ages > 89: Mask specific day/month, retaining year where present
    const redactDateWithYear = (match) => {
      const yearMatch = match.match(/\b(19\d{2}|20\d{2})\b/);
      return yearMatch ? `[REDACTED_DATE_RETAINED_YEAR-${yearMatch[0]}]` : '[REDACTED_DATE]';
    };
    scrubbedText = scrubbedText.replace(this.patterns.date, redactDateWithYear);
    scrubbedText = scrubbedText.replace(this.patterns.isoDate, redactDateWithYear);
    scrubbedText = scrubbedText.replace(this.patterns.ageOver89, '[REDACTED_AGE_90+]');

    // D. Geographic subdivision obfuscation (street addresses and zip/pin codes)
    scrubbedText = scrubbedText.replace(this.patterns.streetAddress, '[REDACTED_ADDRESS]');
    scrubbedText = scrubbedText.replace(this.patterns.zipCode, '[REDACTED_LOCATION]');

    // E. Context-aware Name Recognition & Redaction (preserves prefix/label, redacts full name)
    for (const pattern of this.namePatterns) {
      pattern.lastIndex = 0;
      scrubbedText = scrubbedText.replace(pattern, (match, prefix, capturedName) => {
        if (!capturedName || this._isAllowlistedNameSpan(capturedName)) {
          return match;
        }
        const hasColon = match.includes(':');
        return hasColon ? `${prefix}: [REDACTED_NAME]` : `${prefix} [REDACTED_NAME]`;
      });
    }

    return scrubbedText;
  }

  /**
   * Check if text contains potential PHI (for logging/alerting)
   * @param {string} text
   * @returns {object} { hasPhi: boolean, categories: string[] }
   */
  detectPhi(text) {
    if (!text || typeof text !== 'string') return { hasPhi: false, categories: [] };

    const categories = [];
    for (const [category, pattern] of Object.entries(this.patterns)) {
      pattern.lastIndex = 0;
      if (pattern.test(text)) {
        categories.push(category);
      }
      pattern.lastIndex = 0;
    }

    // Check name patterns while respecting whole-word clinical allowlist
    let foundName = false;
    for (const pattern of this.namePatterns) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const capturedName = match[2];
        if (capturedName && !this._isAllowlistedNameSpan(capturedName)) {
          foundName = true;
          break;
        }
      }
      pattern.lastIndex = 0;
      if (foundName) break;
    }

    if (foundName) {
      categories.push('name');
    }

    return { hasPhi: categories.length > 0, categories };
  }
}

const scrubberInstance = new ZDPHIScrubber();
module.exports = scrubberInstance;
