const crypto = require('crypto');

/**
 * ABDM Interoperability & FHIR R4 Formatter Service
 *
 * Translates Med-Verify PRO claims, user attributes, and AI fact-check outcomes
 * into standard, valid HL7 FHIR R4 (Fast Healthcare Interoperability Resources)
 * Document Bundle packages compliant with India's Ayushman Bharat Digital Mission (ABDM) NRCeS specs.
 */
class FHIRFormatter {
  /**
   * Normalize verification outcomes from /api/verify payloads, direct factCheckClaim() results, or Prisma History rows.
   */
  _extractVerdictFields(verificationResult) {
    if (!verificationResult || typeof verificationResult !== 'object') {
      return {
        verdict: 'UNVERIFIED',
        headline: 'Claim analysis in progress',
        confidence: 0
      };
    }

    const nestedVerdict =
      verificationResult.verdict && typeof verificationResult.verdict === 'object'
        ? verificationResult.verdict
        : null;

    const verdict =
      typeof verificationResult.verdict === 'string'
        ? verificationResult.verdict
        : nestedVerdict?.verdict || 'UNVERIFIED';

    const headline =
      nestedVerdict?.headline ||
      verificationResult.headline ||
      verificationResult.synthesis ||
      verificationResult.claim ||
      'Claim analysis in progress';

    const rawConfidence = nestedVerdict?.confidence ?? verificationResult.confidence ?? 0;
    const numericConfidence = Number(rawConfidence);
    const confidence = Number.isFinite(numericConfidence) ? numericConfidence : 0;

    return { verdict, headline, confidence };
  }

  /**
   * Translates a verification result into an ABDM FHIR R4 Document Bundle
   * @param {Object} user - Authenticated user account data
   * @param {Object} verificationResult - Med-Verify claim output payload or DB History record
   * @returns {Object} - FHIR R4 Document Bundle JSON structure
   */
  toABDMDocumentBundle(user, verificationResult) {
    const timestamp = new Date().toISOString();
    const bundleId = `abdm-bundle-${crypto.randomUUID()}`;
    const compositionUuid = crypto.randomUUID();
    const patientUuid = crypto.randomUUID();
    const orgUuid = crypto.randomUUID();
    const obsUuid = crypto.randomUUID();

    const rawUserId = user?.id || user?._id || 'anonymous-patient';
    const patientResourceId = String(rawUserId).replace(/[^A-Za-z0-9\-.]/g, '').slice(0, 64) || 'anonymous-patient';

    const displayName = (typeof user?.name === 'string' && user.name.trim()) ? user.name.trim() : 'Anonymous Patient';
    const nameParts = displayName.split(/\s+/);
    const familyName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : displayName;
    const givenNames = nameParts.length > 1 ? nameParts.slice(0, -1) : [displayName];

    const { verdict, headline, confidence } = this._extractVerdictFields(verificationResult);

    const compositionFullUrl = `urn:uuid:${compositionUuid}`;
    const patientFullUrl = `urn:uuid:${patientUuid}`;
    const orgFullUrl = `urn:uuid:${orgUuid}`;
    const obsFullUrl = `urn:uuid:${obsUuid}`;

    const patientIdentifiers = [];
    if (user?.abhaId) {
      patientIdentifiers.push({
        system: 'https://healthid.ndhm.gov.in',
        value: String(user.abhaId),
        use: 'official'
      });
    } else {
      patientIdentifiers.push({
        system: 'https://medverify.pro/patient',
        value: patientResourceId,
        use: 'temp'
      });
    }

    const patientResource = {
      resourceType: 'Patient',
      id: patientResourceId,
      meta: {
        profile: [
          'https://nrces.in/ndhm/fhir/r4/StructureDefinition/Patient'
        ]
      },
      identifier: patientIdentifiers,
      name: [
        {
          text: displayName,
          family: familyName,
          given: givenNames
        }
      ],
      gender: user?.gender || 'unknown'
    };

    if (user?.phone) {
      patientResource.telecom = [
        {
          system: 'phone',
          value: String(user.phone),
          use: 'mobile'
        }
      ];
    }

    return {
      resourceType: 'Bundle',
      id: bundleId,
      meta: {
        versionId: '1',
        lastUpdated: timestamp,
        profile: [
          'https://nrces.in/ndhm/fhir/r4/StructureDefinition/DocumentBundle'
        ]
      },
      identifier: {
        system: 'https://ndhm.gov.in/bundle',
        value: bundleId
      },
      type: 'document',
      timestamp,
      entry: [
        // Entry 1: Composition (must be first entry in a FHIR document bundle)
        {
          fullUrl: compositionFullUrl,
          resource: {
            resourceType: 'Composition',
            id: compositionUuid,
            meta: {
              profile: [
                'https://nrces.in/ndhm/fhir/r4/StructureDefinition/Composition'
              ]
            },
            status: 'final',
            type: {
              coding: [
                {
                  system: 'http://loinc.org',
                  code: '11502-2',
                  display: 'Laboratory report'
                }
              ]
            },
            subject: {
              reference: patientFullUrl,
              display: displayName
            },
            date: timestamp,
            author: [
              {
                reference: orgFullUrl,
                display: 'Med-Verify PRO Telehealth Platform'
              }
            ],
            title: 'Clinical Fact-Check & Verification Observation Document',
            section: [
              {
                title: 'Medical Claim Assessment Summary',
                code: {
                  coding: [
                    {
                      system: 'http://loinc.org',
                      code: '90244-5',
                      display: 'Reason for laboratory order'
                    }
                  ]
                },
                entry: [
                  {
                    reference: obsFullUrl
                  }
                ]
              }
            ]
          }
        },

        // Entry 2: Patient Record
        {
          fullUrl: patientFullUrl,
          resource: patientResource
        },

        // Entry 3: Authoring Organization (referenced by Composition.author)
        {
          fullUrl: orgFullUrl,
          resource: {
            resourceType: 'Organization',
            id: orgUuid,
            meta: {
              profile: [
                'https://nrces.in/ndhm/fhir/r4/StructureDefinition/Organization'
              ]
            },
            name: 'Med-Verify PRO Telehealth Platform'
          }
        },

        // Entry 4: Observation representing the dynamic claim fact-check outcome
        {
          fullUrl: obsFullUrl,
          resource: {
            resourceType: 'Observation',
            id: obsUuid,
            meta: {
              profile: [
                'https://nrces.in/ndhm/fhir/r4/StructureDefinition/Observation'
              ]
            },
            status: 'final',
            category: [
              {
                coding: [
                  {
                    system: 'http://terminology.hl7.org/CodeSystem/observation-category',
                    code: 'laboratory',
                    display: 'Laboratory'
                  }
                ]
              }
            ],
            code: {
              coding: [
                {
                  system: 'http://snomed.info/sct',
                  code: '410604004',
                  display: 'Observation of scientific research verification (finding)'
                }
              ],
              text: 'AI-Powered Clinical Factcheck Verification Outcome'
            },
            subject: {
              reference: patientFullUrl
            },
            effectiveDateTime: timestamp,
            valueString: `Verdict: ${verdict} | Confidence Score: ${confidence}% | Detail: ${headline}`,
            interpretation: [
              {
                coding: [
                  {
                    system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation',
                    code: verdict === 'TRUE' ? 'N' : verdict === 'FALSE' ? 'A' : 'OTH',
                    display: verdict === 'TRUE' ? 'Normal' : verdict === 'FALSE' ? 'Abnormal' : 'Other'
                  }
                ]
              }
            ],
            note: [
              {
                text: 'Verified via Med-Verify PRO leveraging real-time clinical indices (WHO, PubMed, ClinicalTrials, OpenFDA).'
              }
            ]
          }
        }
      ]
    };
  }
}

const formatterInstance = new FHIRFormatter();
module.exports = formatterInstance;
