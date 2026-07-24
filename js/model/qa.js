/**
 * VAULTIS — Q&A assessment service.
 * Questions are admin-defined per pillar; each maps to a Collibra STRING
 * attribute type (namespaced "VAULTIS-{pillar}: {short name}"). Attribute
 * types are created via REST only after explicit user confirmation in the UI,
 * then assigned to the chosen asset types. Stewards answer questions through
 * the dashboard form, which writes attribute values back via the API.
 * Answers are scored with the standard text operators.
 */
import { createAttributeType, assignAttributeToAssetType, getAssetAttributes, setAssetAttribute } from '../api/rest.js';
import { getModel, loadOperatingModel } from './operatingModel.js';
import { uuid } from './measure.js';

export function attributeTypeNameFor(question) {
  return `VAULTIS-${question.pillar}: ${question.shortName}`;
}

export function newQuestion(over = {}) {
  return {
    id: uuid(),
    schemaVersion: 1,
    pillar: 'S',
    shortName: '',
    prompt: '',
    guidance: '',
    attributeTypeId: null,      // set once the attribute type exists
    assetTypeIds: [],           // asset types the question applies to
    operator: 'notEmpty',       // STRING operators from OPERATORS.STRING
    value: null,
    points: 1,
    enabled: true,
    ...over,
  };
}

/** True when the question's backing attribute type exists in the live model. */
export function isQuestionConfigured(q) {
  return !!(q.attributeTypeId && getModel().attributeTypes.byId.has(q.attributeTypeId));
}

/**
 * Ensure the backing attribute type exists (idempotent by name) and is
 * assigned to the question's asset types. Refreshes the operating model
 * cache afterward so the new type resolves everywhere.
 */
export async function provisionQuestionAttribute(question) {
  const name = attributeTypeNameFor(question);
  const m = getModel();
  let attrType = m.attributeTypes.byName.get(name.toLowerCase());
  if (!attrType) {
    attrType = await createAttributeType({
      name,
      description: question.prompt || `VAULTIS Q&A: ${question.shortName}`,
      kind: 'STRING',
      stringType: 'PLAIN_TEXT',
    });
  }
  const assignResults = [];
  for (const assetTypeId of question.assetTypeIds || []) {
    assignResults.push(await assignAttributeToAssetType(assetTypeId, attrType.id));
  }
  await loadOperatingModel({ force: true });
  return { attributeTypeId: attrType.id, name, assignResults };
}

/** Read current answers for one asset across a set of questions. */
export async function readAnswers(assetId, questions) {
  const attrs = await getAssetAttributes(assetId);
  const byTypeId = new Map();
  for (const a of attrs) {
    const tid = a.type?.id;
    if (tid && !byTypeId.has(tid)) byTypeId.set(tid, a);
  }
  return questions.map((q) => ({
    question: q,
    attribute: q.attributeTypeId ? byTypeId.get(q.attributeTypeId) || null : null,
    value: q.attributeTypeId ? (byTypeId.get(q.attributeTypeId)?.value ?? '') : '',
  }));
}

/** Write one answer back to Collibra (create-or-update the attribute). */
export async function writeAnswer(assetId, question, value) {
  if (!question.attributeTypeId) throw new Error('Question has no backing attribute type yet.');
  return setAssetAttribute(assetId, question.attributeTypeId, value);
}
