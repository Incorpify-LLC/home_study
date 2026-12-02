import { applyD1Migrations, env, SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';

declare module 'cloudflare:test' {
	interface ProvidedEnv {
		TEST_MIGRATIONS: D1Migration[];
	}
}

const studentEmail = 'student-mix@example.test';

function accessHeaders(email: string, json = false): HeadersInit {
	return {
		'cf-access-test-email': email,
		...(json ? { 'content-type': 'application/json' } : {}),
	};
}

beforeAll(async () => {
	await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
	await env.DB.batch([
		env.DB.prepare(`INSERT INTO users (id, role, display_name, email) VALUES ('student-mix', 'student', 'Student Mix', ?)`).bind(
			studentEmail,
		),
		env.DB.prepare(`INSERT INTO student_profiles (user_id, board, class_level, exam_year) VALUES ('student-mix', 'CISCE', 'VIII', NULL)`),
	]);
	// A dedicated template that exercises the full response-type mix end to end.
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO curriculum_topics (id, board, exam_year, class_level, subject, unit, topic, learning_objective, review_status, version)
			 VALUES ('topic-mix-check', 'CISCE', NULL, 'VIII', 'Mathematics', 'Number System', 'Response type check', 'Exercise every response question type end to end.', 'reviewed', 1)`,
		),
		env.DB.prepare(
			`INSERT INTO learning_modules (id, topic_id, title, overview, key_points_json, worked_example_json, practice_advice, review_status, version)
			 VALUES ('module-mix-check', 'topic-mix-check', 'Response type check', 'A check module.',
			         '["Point one."]', '{"prompt":"1+1?","steps":["Add."],"answer":"2"}', 'Show your method.', 'reviewed', 1)`,
		),
		env.DB.prepare(
			`INSERT INTO assignment_templates (id, module_id, class_level, subject, title, instructions, estimated_minutes, review_status, active, version, sequence)
			 VALUES ('template-mix-check', 'module-mix-check', 'VIII', 'Mathematics', 'Response type check', 'Answer every question.', 30, 'reviewed', 1, 1, 99)`,
		),
		env.DB.prepare(
			`INSERT INTO questions (id, topic_id, question_type, prompt, options_json, answer_json, rationale, difficulty, requires_rough_work, review_status, version, marks)
			 VALUES
			   ('mix-check-q1', 'topic-mix-check', 'single_choice', 'Which is a rational number?', '[{"id":"a","label":"sqrt(2)"},{"id":"b","label":"3/4"},{"id":"c","label":"pi"},{"id":"d","label":"sqrt(5)"}]', '{"choice":"b"}', '3/4 is a ratio of integers.', 1, 0, 'reviewed', 1, 1),
			   ('mix-check-q2', 'topic-mix-check', 'numeric', 'Calculate 3/4 as a decimal.', NULL, '{"value":0.75,"tolerance":0.000001}', '3/4 = 0.75.', 1, 0, 'reviewed', 1, 1),
			   ('mix-check-q3', 'topic-mix-check', 'short_response', 'Define a rational number and give one example.', NULL,
			    '{"modelAnswer":"A rational number is any number expressible as p/q, where p and q are integers and q is not zero. An example is 3/4.","criteria":[{"id":"c1","description":"States the p/q form with integers and q not zero","marks":1},{"id":"c2","description":"Gives a valid example","marks":1}]}',
			    'One mark for the definition, one for a valid example.', 2, 0, 'reviewed', 1, 2),
			   ('mix-check-q4', 'topic-mix-check', 'long_response', 'A tank held 3/4 litre of water and 1/2 litre was used. (i) How much water remained? (ii) Show the fraction subtraction. (iii) Write the result as a decimal.', NULL,
			    '{"modelAnswer":"(i) 1/4 litre remained. (ii) With a common denominator: 3/4 - 2/4 = 1/4. (iii) 1/4 = 0.25 litre.","criteria":[{"id":"c1","description":"Correct remaining amount","marks":1},{"id":"c2","description":"Valid subtraction shown with a common denominator","marks":1},{"id":"c3","description":"Correct decimal conversion","marks":1},{"id":"c4","description":"Method set out clearly","marks":1}]}',
			    'One mark per part plus one for clear working.', 3, 1, 'reviewed', 1, 4)`,
		),
		env.DB.prepare(
			`INSERT INTO assignment_template_items (template_id, question_id, position) VALUES
			   ('template-mix-check', 'mix-check-q1', 0),
			   ('template-mix-check', 'mix-check-q2', 1),
			   ('template-mix-check', 'mix-check-q3', 2),
			   ('template-mix-check', 'mix-check-q4', 3)`,
		),
	]);
});

async function createMixAssignment(): Promise<string> {
	const existing = await env.DB.prepare(
		`SELECT id FROM assignments WHERE student_id = 'student-mix' AND template_id = 'template-mix-check'`,
	).first<{ id: string }>();
	if (existing) return existing.id;
	const assignmentId = 'assignment-mix-check';
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO assignments (id, student_id, assigned_for, status, estimated_minutes, template_id)
			 VALUES (?, 'student-mix', '2026-12-02', 'assigned', 30, 'template-mix-check')`,
		).bind(assignmentId),
		env.DB.prepare(
			`INSERT INTO assignment_items (assignment_id, question_id, position)
			 SELECT ?, question_id, position FROM assignment_template_items WHERE template_id = 'template-mix-check'`,
		).bind(assignmentId),
	]);
	return assignmentId;
}

async function saveResponse(assignmentId: string, questionId: string, answer: unknown): Promise<Response> {
	return SELF.fetch(`https://study.saneax.in/api/learning/assignments/${assignmentId}/responses`, {
		method: 'PUT',
		headers: accessHeaders(studentEmail, true),
		body: JSON.stringify({ questionId, answer }),
	});
}

describe('response question types: schema and validation', () => {
	it('accepts a short_response answer with non-empty text', async () => {
		const assignmentId = await createMixAssignment();
		const response = await saveResponse(assignmentId, 'mix-check-q3', { text: 'A number written as p/q with q not zero; 3/4.' });
		expect(response.status).toBe(200);
	});

	it('rejects an empty or oversized short_response answer', async () => {
		const assignmentId = await createMixAssignment();
		expect((await saveResponse(assignmentId, 'mix-check-q3', { text: '   ' })).status).toBe(400);
		expect((await saveResponse(assignmentId, 'mix-check-q3', { text: 'x'.repeat(601) })).status).toBe(400);
	});

	it('rejects a long_response answer that is too brief or too long', async () => {
		const assignmentId = await createMixAssignment();
		expect((await saveResponse(assignmentId, 'mix-check-q4', { text: 'hi' })).status).toBe(400);
		expect((await saveResponse(assignmentId, 'mix-check-q4', { text: 'x'.repeat(4001) })).status).toBe(400);
	});
});

describe('response question types: submission and self-check', () => {
	it('stores constructed responses with a null objective score and marks them pending', async () => {
		const assignmentId = await createMixAssignment();
		await saveResponse(assignmentId, 'mix-check-q1', { choice: 'b' });
		await saveResponse(assignmentId, 'mix-check-q2', { value: 0.75 });
		await saveResponse(assignmentId, 'mix-check-q3', {
			text: 'A rational number is p/q with integers p and q and q not zero; for example 3/4.',
		});
		await saveResponse(assignmentId, 'mix-check-q4', { text: '(i) 1/4 litre. (ii) 3/4 - 2/4 = 1/4. (iii) 0.25.' });

		const response = await SELF.fetch(`https://study.saneax.in/api/learning/assignments/${assignmentId}/submit`, {
			method: 'POST',
			headers: accessHeaders(studentEmail, true),
		});
		expect(response.status).toBe(200);
		const payload = (await response.json()) as {
			result: {
				earned: number;
				possible: number;
				pendingMarks: number;
				corrections: Array<{
					questionId: string;
					type: string;
					score: number | null;
					criteria: Array<{ id: string; description: string; marks: number }>;
				}>;
			};
		};
		// Objective questions: 2 marks earned of 2 possible immediately.
		// Constructed responses: 6 marks pending until the learner self-checks.
		expect(payload.result.possible).toBe(8);
		expect(payload.result.earned).toBe(2);
		expect(payload.result.pendingMarks).toBe(6);
		const short = payload.result.corrections.find((correction) => correction.type === 'short_response')!;
		expect(short.score).toBeNull();
		expect(short.criteria).toHaveLength(2);
		const long = payload.result.corrections.find((correction) => correction.type === 'long_response')!;
		expect(long.score).toBeNull();
		expect(long.criteria.map((criterion) => criterion.marks)).toEqual([1, 1, 1, 1]);

		const attempts = await env.DB.prepare(
			`SELECT question_id, objective_score, final_score FROM attempts WHERE assignment_id = ? ORDER BY question_id`,
		)
			.bind(assignmentId)
			.all<{ question_id: string; objective_score: number | null; final_score: number | null }>();
		const shortAttempt = attempts.results.find((row) => row.question_id === 'mix-check-q3')!;
		expect(shortAttempt.objective_score).toBeNull();
		expect(shortAttempt.final_score).toBeNull();
		const mcqAttempt = attempts.results.find((row) => row.question_id === 'mix-check-q1')!;
		expect(mcqAttempt.objective_score).toBe(1);
	});

	it('lets the learner self-check criteria, which sets the final score', async () => {
		const assignmentId = await createMixAssignment();
		const response = await SELF.fetch(`https://study.saneax.in/api/learning/assignments/${assignmentId}/self-check`, {
			method: 'POST',
			headers: accessHeaders(studentEmail, true),
			body: JSON.stringify({
				answers: [
					{ questionId: 'mix-check-q3', criteria: ['c1', 'c2'] },
					{ questionId: 'mix-check-q4', criteria: ['c1', 'c2', 'c3'] },
				],
			}),
		});
		expect(response.status).toBe(200);
		const payload = (await response.json()) as {
			result: { earned: number; possible: number; pendingMarks: number; corrections: Array<{ questionId: string; score: number | null }> };
		};
		expect(payload.result.pendingMarks).toBe(0);
		// 2 objective + 2 short + 3 of 4 long marks.
		expect(payload.result.earned).toBe(7);
		expect(payload.result.possible).toBe(8);
		const shortScore = payload.result.corrections.find((correction) => correction.questionId === 'mix-check-q3')!.score;
		const longScore = payload.result.corrections.find((correction) => correction.questionId === 'mix-check-q4')!.score;
		expect(shortScore).toBe(1);
		expect(longScore).toBeCloseTo(0.75);

		const attempts = await env.DB.prepare(
			`SELECT objective_score, final_score FROM attempts WHERE assignment_id = ? AND question_id = 'mix-check-q4'`,
		)
			.bind(assignmentId)
			.first<{ objective_score: number | null; final_score: number | null }>();
		expect(attempts?.objective_score).toBeNull();
		expect(attempts?.final_score).not.toBeNull();
	});

	it('rejects self-checks that are not submitted, unknown, or for objective questions', async () => {
		const assignmentId = await createMixAssignment();
		const target = `https://study.saneax.in/api/learning/assignments/${assignmentId}/self-check`;
		const invalid = await SELF.fetch(target, {
			method: 'POST',
			headers: accessHeaders(studentEmail, true),
			body: JSON.stringify({ answers: [{ questionId: 'mix-check-q1', criteria: ['c1'] }] }),
		});
		expect(invalid.status).toBe(400);
		const unknown = await SELF.fetch(target, {
			method: 'POST',
			headers: accessHeaders(studentEmail, true),
			body: JSON.stringify({ answers: [{ questionId: 'mix-check-q-none', criteria: [] }] }),
		});
		expect(unknown.status).toBe(400);
	});

	it('renders constructed-response fields, model answers and criteria self-check in the UI', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		// Learner inputs: a textarea for constructed-response questions.
		expect(page).toContain("question.type === 'short_response' || question.type === 'long_response'");
		expect(page).toContain("textarea.setAttribute('aria-label'");
		expect(page).toContain('const text = textarea.value.trim();');
		expect(page).toContain('{ text }');
		// Corrections: model answer + criteria self-check, never a raw JSON dump.
		expect(page).toContain('function renderSelfCheck(');
		expect(page).toContain('criteria-genuinely-covered');
		expect(page).toContain('Save my self-check');
		expect(page).toContain('Pending self-check');
		// answerText renders written answers instead of JSON.
		expect(page).toContain("if (typeof answer === 'object' && 'text' in answer)");
	});
});
