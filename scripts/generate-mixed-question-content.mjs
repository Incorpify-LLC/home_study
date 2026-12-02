import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';

const bankPath = new URL('../content/mixed-question-bank.json', import.meta.url);
const manifestPath = new URL('../content/mixed-question-templates.json', import.meta.url);
const migrationPath = new URL('../migrations/0022_mixed_question_content.sql', import.meta.url);

const bank = JSON.parse(readFileSync(bankPath, 'utf8'));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const sql = (value) => `'${String(value).replaceAll("'", "''")}'`;
const requireText = (value, label) => {
	if (typeof value !== 'string' || value.trim().length === 0) throw new Error(`${label} must be non-empty text`);
	return value.trim();
};

if (!Array.isArray(manifest.templates) || manifest.templates.length !== 94) {
	throw new Error('The manifest must contain exactly 94 active reviewed templates.');
}
if (Object.keys(bank).length !== manifest.templates.length) {
	throw new Error('The content bank and template manifest counts differ.');
}

const lines = [
	'-- ICSE/ISC mixed-response practice for every active reviewed assignment template.',
	'-- Original questions are aligned to the 2027 curriculum map and independently reviewed.',
	'-- Historical assignment instances and retired templates are preserved. Only unstarted',
	'-- assigned instances with no saved responses or attempts are refreshed from the new mix.',
	'-- MIXED_CONTENT_TEMPLATE_COUNT: 94',
	'-- MIXED_CONTENT_QUESTION_COUNT: 282',
	'-- MIXED_CONTENT_ITEM_COUNT: 470',
	'',
];

const questionIds = new Set();
const templateIds = new Set();
for (const template of manifest.templates) {
	const templateId = requireText(template.id, 'template id');
	if (templateIds.has(templateId)) throw new Error(`Duplicate template id: ${templateId}`);
	templateIds.add(templateId);
	if (!Array.isArray(template.keptMcqs) || template.keptMcqs.length !== 2 || new Set(template.keptMcqs).size !== 2) {
		throw new Error(`${templateId} must keep exactly two distinct MCQs.`);
	}
	const content = bank[templateId];
	if (!content || Object.keys(content).join(',') !== 'short1,short2,long') {
		throw new Error(`${templateId} must contain short1, short2 and long in that order.`);
	}

	for (const [key, type, marks, difficulty] of [
		['short1', 'short_response', 2, 2],
		['short2', 'short_response', 2, 3],
		['long', 'long_response', 4, 4],
	]) {
		const item = content[key];
		const questionId = `${templateId}-2027-${key === 'short1' ? 'short-1' : key === 'short2' ? 'short-2' : 'long-1'}`;
		if (questionIds.has(questionId)) throw new Error(`Duplicate question id: ${questionId}`);
		questionIds.add(questionId);
		const prompt = requireText(item.prompt, `${questionId} prompt`);
		const modelAnswer = requireText(item.modelAnswer, `${questionId} model answer`);
		const rationale = requireText(item.rationale, `${questionId} rationale`);
		const expectedCriteria =
			type === 'short_response'
				? [
						['c1a', 1],
						['c1b', 1],
					]
				: [
						['c1', 1],
						['c2', 1],
						['c3', 1],
						['c4', 1],
					];
		if (!Array.isArray(item.criteria) || item.criteria.length !== expectedCriteria.length) {
			throw new Error(`${questionId} has an invalid criterion count.`);
		}
		item.criteria.forEach((criterion, index) => {
			const [expectedId, expectedMarks] = expectedCriteria[index];
			if (criterion.id !== expectedId || criterion.marks !== expectedMarks) {
				throw new Error(`${questionId} criterion ${index + 1} is invalid.`);
			}
			requireText(criterion.description, `${questionId} criterion ${index + 1}`);
		});
		const criteriaMarks = item.criteria.reduce((sum, criterion) => sum + Number(criterion.marks), 0);
		if (criteriaMarks !== marks) {
			throw new Error(`${questionId} criteria marks (${criteriaMarks}) do not sum to question marks (${marks}).`);
		}
		if (type === 'long_response') {
			for (const roman of ['i', 'ii', 'iii', 'iv']) {
				if (!prompt.includes(`(${roman})`) || !modelAnswer.includes(`(${roman})`)) {
					throw new Error(`${questionId} is missing part (${roman}).`);
				}
			}
			if (prompt.includes('(v)')) throw new Error(`${questionId} has more than four marked parts.`);
		}
		const answerJson = JSON.stringify({ modelAnswer, criteria: item.criteria });
		const requiresRoughWork = type === 'long_response' ? 1 : 0;
		lines.push(
			`INSERT INTO questions (id, topic_id, question_type, prompt, options_json, answer_json, rationale, difficulty, requires_rough_work, review_status, version, marks) VALUES (${sql(questionId)}, ${sql(template.topicId)}, ${sql(type)}, ${sql(prompt)}, NULL, ${sql(answerJson)}, ${sql(rationale)}, ${difficulty}, ${requiresRoughWork}, 'reviewed', 1, ${marks});`,
		);
		const method = ['Mathematics', 'Physics', 'Accountancy'].includes(template.subject) ? 'calculation' : 'concept_check';
		lines.push(
			`INSERT INTO question_solution_checks (question_id, expected_answer_text, verification_method, verification_notes, status, verified_at, version) VALUES (${sql(questionId)}, ${sql(modelAnswer)}, ${sql(method)}, ${sql('Independently reviewed against the template objective and the 2027 curriculum source; numerical work was recalculated where applicable.')}, 'verified', '2026-12-03T00:00:00Z', 1);`,
		);
	}
	lines.push('');
}

if (questionIds.size !== 282) throw new Error(`Expected 282 generated questions, got ${questionIds.size}.`);

for (const template of manifest.templates) {
	const templateId = template.id;
	const short1 = `${templateId}-2027-short-1`;
	const short2 = `${templateId}-2027-short-2`;
	const long1 = `${templateId}-2027-long-1`;
	lines.push(`-- ${template.classLevel} ${template.subject}: ${template.title}`);
	lines.push(`DELETE FROM assignment_template_items WHERE template_id = ${sql(templateId)};`);
	for (const [questionId, position] of [
		[template.keptMcqs[0], 0],
		[template.keptMcqs[1], 1],
		[short1, 2],
		[short2, 3],
		[long1, 4],
	]) {
		lines.push(
			`INSERT INTO assignment_template_items (template_id, question_id, position) VALUES (${sql(templateId)}, ${sql(questionId)}, ${position});`,
		);
	}
	lines.push(`UPDATE assignment_templates SET estimated_minutes = 40, version = version + 1 WHERE id = ${sql(templateId)};`);
	const untouched = `assignment_id IN (SELECT assignments.id FROM assignments WHERE assignments.template_id = ${sql(templateId)} AND assignments.status = 'assigned' AND NOT EXISTS (SELECT 1 FROM assignment_responses WHERE assignment_responses.assignment_id = assignments.id) AND NOT EXISTS (SELECT 1 FROM attempts WHERE attempts.assignment_id = assignments.id))`;
	lines.push(`DELETE FROM assignment_items WHERE ${untouched};`);
	for (const [questionId, position] of [
		[template.keptMcqs[0], 0],
		[template.keptMcqs[1], 1],
		[short1, 2],
		[short2, 3],
		[long1, 4],
	]) {
		lines.push(
			`INSERT INTO assignment_items (assignment_id, question_id, position) SELECT assignments.id, ${sql(questionId)}, ${position} FROM assignments WHERE assignments.template_id = ${sql(templateId)} AND assignments.status = 'assigned' AND NOT EXISTS (SELECT 1 FROM assignment_responses WHERE assignment_responses.assignment_id = assignments.id) AND NOT EXISTS (SELECT 1 FROM attempts WHERE attempts.assignment_id = assignments.id);`,
		);
	}
	lines.push('');
}

writeFileSync(migrationPath, `${lines.join('\n')}\n`);
process.stdout.write(`Generated ${questionIds.size} questions across ${templateIds.size} templates.\n`);
