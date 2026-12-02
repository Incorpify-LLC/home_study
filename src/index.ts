import {
	ensureFreshPlan,
	exerciseForParent,
	istToday,
	pendingChapters,
	reschedulePlan,
	saveSettings,
	todaysTemplateIds,
	validateSettings,
	type PlanEnv,
} from './plan';
import { demoState, switchDemoClass, resetDemoProgress } from './demo';
import { PLAN_START_DATE, WARMUP_DATE, isWarmupDay } from './reset';
import { addHeroReward, awardSubmissionXp, completeCorrections, heroSummary, markExcusedDay, type HeroEnv } from './hero';
import { scoreMatching, scoreMultipleSelect, scoreNumeric } from './board/grade';
import { boardParitySnapshot } from './board/assemble';
import {
	checkThrottle,
	clearFailures,
	clearedSessionCookie,
	createSession,
	hashEnrolmentCode,
	hashPassword,
	recordFailure,
	revokeSession,
	userFromCookieSession,
	verifyPassword,
} from './demo-auth';

interface Env {
	ACCESS_AUD: string;
	ACCESS_TEAM_DOMAIN: string;
	ACCESS_TEST_MODE?: string;
	ASSETS: Fetcher;
	DB: D1Database;
	ROUGH_WORK: R2Bucket;
}

const securityHeaders = {
	'content-security-policy':
		"default-src 'self'; base-uri 'none'; connect-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; frame-src https://www.youtube-nocookie.com; img-src 'self' data:; manifest-src 'self'; object-src 'none'; script-src 'self' 'sha256-bamSnx/e8pxuKo5AO+3pIGo6nJrkM+o7zuJbYzGMOr0='; style-src 'self' 'sha256-0Dped/CA85xn0p19/MgKWcdel4B20ILv2s69QK1eIvc='; style-src-attr 'unsafe-inline'; upgrade-insecure-requests",
	'cross-origin-opener-policy': 'same-origin',
	'cross-origin-resource-policy': 'same-origin',
	'permissions-policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
	'referrer-policy': 'no-referrer',
	'strict-transport-security': 'max-age=31536000; includeSubDomains',
	'x-content-type-options': 'nosniff',
	'x-frame-options': 'DENY',
};

const jsonHeaders = {
	...securityHeaders,
	'cache-control': 'no-store',
	'content-type': 'application/json; charset=utf-8',
};

function secureAssetResponse(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
	headers.set('cache-control', 'no-store');
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

type SessionUser = {
	id: string;
	role: 'parent' | 'student' | 'reviewer';
	display_name: string;
	is_demo: number;
};

type StudentSummary = {
	id: string;
	displayName: string;
	classLevel: string;
	board: string | null;
	examYear: number | null;
};

type LearningTemplate = {
	templateId: string;
	sequence: number;
	classLevel: string;
	subject: string;
	title: string;
	instructions: string;
	estimatedMinutes: number;
	moduleTitle: string;
	overview: string;
	keyPointsJson: string;
	workedExampleJson: string;
	practiceAdvice: string;
};

type AssignmentRecord = {
	id: string;
	status: string;
	templateId: string;
	sequence: number;
	classLevel: string;
	subject: string;
	title: string;
	instructions: string;
	estimatedMinutes: number;
	moduleTitle: string;
	overview: string;
	keyPointsJson: string;
	workedExampleJson: string;
	practiceAdvice: string;
};

type AssignmentVideoResource = {
	youtubeVideoId: string;
	videoTitle: string;
	channelTitle: string;
	minimumHeight: number;
};

type QuestionRecord = {
	id: string;
	type: string;
	prompt: string;
	optionsJson: string | null;
	requiresRoughWork: number;
	marks: number;
	position: number;
	responseJson: string | null;
	confidence: number | null;
};

type SubmissionQuestion = {
	id: string;
	type: string;
	answerJson: string;
	responseJson: string;
	confidence: number | null;
	elapsedSeconds: number | null;
	topicId: string;
};

type CorrectionRecord = {
	id: string;
	prompt: string;
	topic: string;
	answerJson: string;
	correctAnswerJson: string;
	rationale: string;
	score: number | null;
	confidence: number | null;
};

function decodeBase64Url(value: string): Uint8Array {
	if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) throw new Error('Invalid base64url value.');
	const base64 = value
		.replace(/-/g, '+')
		.replace(/_/g, '/')
		.padEnd(Math.ceil(value.length / 4) * 4, '=');
	return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function decodeJwtJson(value: string): Record<string, unknown> {
	const decoded = new TextDecoder().decode(decodeBase64Url(value));
	const parsed: unknown = JSON.parse(decoded);
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Invalid JWT JSON.');
	return parsed as Record<string, unknown>;
}

export async function verifyAccessJwt(
	token: string,
	expectedAudience: string,
	teamDomain: string,
	fetcher: typeof fetch = fetch,
	nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<{ email: string } | null> {
	try {
		const [headerText, payloadText, signatureText, extra] = token.split('.');
		if (!headerText || !payloadText || !signatureText || extra !== undefined) return null;
		const header = decodeJwtJson(headerText);
		const claims = decodeJwtJson(payloadText);
		if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

		const normalizedTeamDomain = teamDomain
			.trim()
			.toLowerCase()
			.replace(/^https:\/\//, '')
			.replace(/\/$/, '');
		const expectedIssuer = `https://${normalizedTeamDomain}`;
		const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
		if (
			!normalizedTeamDomain.endsWith('.cloudflareaccess.com') ||
			!audience.includes(expectedAudience) ||
			claims.iss !== expectedIssuer ||
			claims.type !== 'app' ||
			typeof claims.exp !== 'number' ||
			claims.exp <= nowSeconds ||
			(typeof claims.nbf === 'number' && claims.nbf > nowSeconds) ||
			typeof claims.email !== 'string' ||
			claims.email.trim().length === 0
		) {
			return null;
		}

		const certsResponse = await fetcher(`${expectedIssuer}/cdn-cgi/access/certs`, { headers: { accept: 'application/json' } });
		if (!certsResponse.ok) return null;
		const certs: unknown = await certsResponse.json();
		if (typeof certs !== 'object' || certs === null || !('keys' in certs) || !Array.isArray(certs.keys)) return null;
		const jwk = certs.keys.find(
			(candidate): candidate is JsonWebKey & { kid: string } =>
				typeof candidate === 'object' &&
				candidate !== null &&
				'kid' in candidate &&
				candidate.kid === header.kid &&
				'kty' in candidate &&
				candidate.kty === 'RSA',
		);
		if (!jwk) return null;
		const publicKey = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
		const verified = await crypto.subtle.verify(
			'RSASSA-PKCS1-v1_5',
			publicKey,
			decodeBase64Url(signatureText),
			new TextEncoder().encode(`${headerText}.${payloadText}`),
		);
		return verified ? { email: claims.email.trim().toLowerCase() } : null;
	} catch {
		return null;
	}
}

async function accessEmail(request: Request, env: Env): Promise<string | null> {
	if (env.ACCESS_TEST_MODE === 'true') {
		const testEmail = request.headers.get('cf-access-test-email')?.trim().toLowerCase();
		return testEmail || null;
	}
	const assertion = request.headers.get('cf-access-jwt-assertion');
	if (!assertion || !env.ACCESS_AUD || !env.ACCESS_TEAM_DOMAIN) return null;
	const identity = await verifyAccessJwt(assertion, env.ACCESS_AUD, env.ACCESS_TEAM_DOMAIN);
	return identity?.email ?? null;
}

async function authenticatedUser(request: Request, env: Env): Promise<SessionUser | null> {
	const email = await accessEmail(request, env);
	if (email) {
		return env.DB.prepare(
			`SELECT id, role, display_name, is_demo
			 FROM users
			 WHERE active = 1 AND lower(email) = ?`,
		)
			.bind(email)
			.first<SessionUser>();
	}
	// No Access identity: fall back to a demo-account cookie session. Cookie sign-in
	// is only ever issued to, and honoured for, `is_demo = 1` accounts.
	return userFromCookieSession(env, request) as Promise<SessionUser | null>;
}

async function sessionState(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	return user
		? json({
				authenticated: true,
				user: { displayName: user.display_name, role: user.role, demo: user.is_demo === 1 },
			})
		: json({ authenticated: false });
}

function parentOnly(user: SessionUser | null): Response | null {
	if (!user) return json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	if (user.role !== 'parent') return json({ error: 'forbidden', message: 'This action is available only to a parent.' }, 403);
	return null;
}

function studentOnly(user: SessionUser | null): Response | null {
	if (!user) return json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	if (user.role !== 'student') return json({ error: 'forbidden', message: 'This action is available only to a student.' }, 403);
	return null;
}

async function listStudents(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = parentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const result = await env.DB.prepare(
		`SELECT users.id,
		        users.display_name AS displayName,
		        student_profiles.class_level AS classLevel,
		        student_profiles.board,
		        student_profiles.exam_year AS examYear
		 FROM parent_students
		 JOIN users ON users.id = parent_students.student_id
		 JOIN student_profiles ON student_profiles.user_id = users.id
		 WHERE parent_students.parent_id = ? AND users.active = 1
		 ORDER BY lower(users.display_name), users.id`,
	)
		.bind(user.id)
		.all<StudentSummary>();
	return json({ students: result.results });
}

function parseStoredJson<T>(value: string): T {
	return JSON.parse(value) as T;
}

async function reviewedTemplateForStudent(
	env: Env,
	studentId: string,
	afterSequence = 0,
	subject?: string | null,
): Promise<LearningTemplate | null> {
	return env.DB.prepare(
		`SELECT assignment_templates.id AS templateId,
		        assignment_templates.sequence,
		        assignment_templates.class_level AS classLevel,
		        assignment_templates.subject,
		        assignment_templates.title,
		        assignment_templates.instructions,
		        assignment_templates.estimated_minutes AS estimatedMinutes,
		        learning_modules.title AS moduleTitle,
		        learning_modules.overview,
		        learning_modules.key_points_json AS keyPointsJson,
		        learning_modules.worked_example_json AS workedExampleJson,
		        learning_modules.practice_advice AS practiceAdvice
		 FROM student_profiles
		 JOIN assignment_templates ON assignment_templates.class_level = student_profiles.class_level
		 JOIN learning_modules ON learning_modules.id = assignment_templates.module_id
		 JOIN curriculum_topics ON curriculum_topics.id = learning_modules.topic_id
		 LEFT JOIN assignments
		   ON assignments.template_id = assignment_templates.id
		  AND assignments.student_id = student_profiles.user_id
		 WHERE student_profiles.user_id = ?
		   AND assignments.id IS NULL
		   AND assignment_templates.sequence > ?
		   AND assignment_templates.active = 1
		   AND assignment_templates.review_status = 'reviewed'
		   AND learning_modules.review_status = 'reviewed'
		   AND curriculum_topics.review_status = 'reviewed'
		   AND (? IS NULL OR assignment_templates.subject = ?)
		   AND (curriculum_topics.board IS NULL OR lower(curriculum_topics.board) = lower(student_profiles.board))
		   AND (curriculum_topics.exam_year IS NULL OR curriculum_topics.exam_year = student_profiles.exam_year)
		 ORDER BY assignment_templates.sequence
		 LIMIT 1`,
	)
		.bind(studentId, afterSequence, subject ?? null, subject ?? null)
		.first<LearningTemplate>();
}

async function templateForStudent(env: Env, studentId: string, templateId: string): Promise<LearningTemplate | null> {
	return env.DB.prepare(
		`SELECT assignment_templates.id AS templateId,
		        assignment_templates.sequence,
		        assignment_templates.class_level AS classLevel,
		        assignment_templates.subject,
		        assignment_templates.title,
		        assignment_templates.instructions,
		        assignment_templates.estimated_minutes AS estimatedMinutes,
		        learning_modules.title AS moduleTitle,
		        learning_modules.overview,
		        learning_modules.key_points_json AS keyPointsJson,
		        learning_modules.worked_example_json AS workedExampleJson,
		        learning_modules.practice_advice AS practiceAdvice
		 FROM student_profiles
		 JOIN assignment_templates ON assignment_templates.class_level = student_profiles.class_level
		 JOIN learning_modules ON learning_modules.id = assignment_templates.module_id
		 JOIN curriculum_topics ON curriculum_topics.id = learning_modules.topic_id
		 WHERE student_profiles.user_id = ?
		   AND assignment_templates.id = ?
		   AND assignment_templates.active = 1
		   AND assignment_templates.review_status = 'reviewed'
		   AND learning_modules.review_status = 'reviewed'
		   AND curriculum_topics.review_status = 'reviewed'
		   AND (curriculum_topics.board IS NULL OR lower(curriculum_topics.board) = lower(student_profiles.board))
		   AND (curriculum_topics.exam_year IS NULL OR curriculum_topics.exam_year = student_profiles.exam_year)`,
	)
		.bind(studentId, templateId)
		.first<LearningTemplate>();
}

async function availableSubjects(env: Env, studentId: string): Promise<string[]> {
	const result = await env.DB.prepare(
		`SELECT DISTINCT assignment_templates.subject
		 FROM student_profiles
		 JOIN assignment_templates ON assignment_templates.class_level = student_profiles.class_level
		 JOIN learning_modules ON learning_modules.id = assignment_templates.module_id
		 JOIN curriculum_topics ON curriculum_topics.id = learning_modules.topic_id
		 WHERE student_profiles.user_id = ?
		   AND assignment_templates.active = 1
		   AND assignment_templates.review_status = 'reviewed'
		   AND learning_modules.review_status = 'reviewed'
		   AND curriculum_topics.review_status = 'reviewed'
		   AND (curriculum_topics.board IS NULL OR lower(curriculum_topics.board) = lower(student_profiles.board))
		   AND (curriculum_topics.exam_year IS NULL OR curriculum_topics.exam_year = student_profiles.exam_year)
		 ORDER BY assignment_templates.subject`,
	)
		.bind(studentId)
		.all<{ subject: string }>();
	return result.results.map((row) => row.subject);
}

async function resolveSubject(request: Request, env: Env, studentId: string): Promise<string | null> {
	const requested = new URL(request.url).searchParams.get('subject');
	if (requested) return requested;
	const subjects = await availableSubjects(env, studentId);
	if (subjects.length === 0) return null;
	// The published calendar is the default learning path. An off-schedule chapter
	// may already be open, but it must not displace work explicitly planned for today.
	const planned = await todaysTemplateIds(env as PlanEnv, studentId);
	const scheduled = planned.keys().next().value;
	if (scheduled) return scheduled;
	const open = await env.DB.prepare(
		`SELECT assignment_templates.subject
		 FROM assignments
		 JOIN assignment_templates ON assignment_templates.id = assignments.template_id
		 WHERE assignments.student_id = ?
		   AND assignments.status IN ('assigned', 'in_progress')
		 ORDER BY assignment_templates.subject
		 LIMIT 1`,
	)
		.bind(studentId)
		.first<{ subject: string }>();
	return open?.subject ?? subjects[0];
}

async function assignmentRecord(env: Env, studentId: string, assignmentId: string): Promise<AssignmentRecord | null> {
	return env.DB.prepare(
		`SELECT assignments.id,
		        assignments.status,
		        assignment_templates.id AS templateId,
		        assignment_templates.sequence,
		        assignment_templates.class_level AS classLevel,
		        assignment_templates.subject,
		        assignment_templates.title,
		        assignment_templates.instructions,
		        assignment_templates.estimated_minutes AS estimatedMinutes,
		        learning_modules.title AS moduleTitle,
		        learning_modules.overview,
		        learning_modules.key_points_json AS keyPointsJson,
		        learning_modules.worked_example_json AS workedExampleJson,
		        learning_modules.practice_advice AS practiceAdvice
		 FROM assignments
		 JOIN assignment_templates ON assignment_templates.id = assignments.template_id
		 JOIN learning_modules ON learning_modules.id = assignment_templates.module_id
		 JOIN curriculum_topics ON curriculum_topics.id = learning_modules.topic_id
		 JOIN student_profiles ON student_profiles.user_id = assignments.student_id
		 WHERE assignments.id = ?
		   AND assignments.student_id = ?
		   AND assignment_templates.class_level = student_profiles.class_level
		   AND assignment_templates.review_status = 'reviewed'
		   AND learning_modules.review_status = 'reviewed'
		   AND curriculum_topics.review_status = 'reviewed'`,
	)
		.bind(assignmentId, studentId)
		.first<AssignmentRecord>();
}

async function assignmentQuestions(env: Env, assignmentId: string): Promise<QuestionRecord[]> {
	const result = await env.DB.prepare(
		`SELECT questions.id,
		        questions.question_type AS type,
		        questions.prompt,
		        questions.options_json AS optionsJson,
		        questions.requires_rough_work AS requiresRoughWork,
		        questions.marks,
		        assignment_items.position,
		        assignment_responses.answer_json AS responseJson,
		        assignment_responses.confidence
		 FROM assignment_items
		 JOIN questions ON questions.id = assignment_items.question_id
		 LEFT JOIN assignment_responses
		   ON assignment_responses.assignment_id = assignment_items.assignment_id
		  AND assignment_responses.question_id = assignment_items.question_id
		 WHERE assignment_items.assignment_id = ?
		   AND questions.review_status = 'reviewed'
		 ORDER BY assignment_items.position`,
	)
		.bind(assignmentId)
		.all<QuestionRecord>();
	return result.results;
}

async function resultForAssignment(env: Env, assignmentId: string): Promise<Record<string, unknown>> {
	const result = await env.DB.prepare(
		`SELECT questions.id,
		        questions.question_type AS type,
		        questions.prompt,
		        curriculum_topics.topic,
		        questions.marks,
		        attempts.answer_json AS answerJson,
		        questions.answer_json AS correctAnswerJson,
		        questions.rationale,
		        attempts.final_score AS finalScore,
		        attempts.objective_score AS objectiveScore,
		        attempts.confidence
		   FROM assignment_items
		   JOIN questions ON questions.id = assignment_items.question_id
		   JOIN curriculum_topics ON curriculum_topics.id = questions.topic_id
		   JOIN attempts
		     ON attempts.assignment_id = assignment_items.assignment_id
		    AND attempts.question_id = assignment_items.question_id
		  WHERE assignment_items.assignment_id = ?
		  ORDER BY assignment_items.position`,
	)
		.bind(assignmentId)
		.all<
			CorrectionRecord & {
				type: string;
				marks: number;
				finalScore: number | null;
				objectiveScore: number | null;
			}
		>();
	const corrections = result.results.map((row) => {
		const correctAnswer = parseStoredJson<Record<string, unknown>>(row.correctAnswerJson);
		const constructed = row.type === 'short_response' || row.type === 'long_response';
		return {
			questionId: row.id,
			type: row.type,
			prompt: row.prompt,
			topic: row.topic,
			marks: row.marks,
			answer: parseStoredJson<unknown>(row.answerJson),
			correctAnswer,
			...(constructed
				? {
						modelAnswer: typeof correctAnswer.modelAnswer === 'string' ? correctAnswer.modelAnswer : null,
						criteria: Array.isArray(correctAnswer.criteria)
							? (correctAnswer.criteria as Array<Record<string, unknown>>).map((criterion) => ({
									id: String(criterion.id),
									description: String(criterion.description ?? ''),
									marks: Number(criterion.marks ?? 1),
								}))
							: [],
					}
				: {}),
			rationale: row.rationale,
			score: row.finalScore ?? row.objectiveScore ?? null,
			confidence: row.confidence,
		};
	});
	const earned = corrections.reduce((sum, correction) => sum + (correction.score ?? 0) * correction.marks, 0);
	const possible = corrections.reduce((sum, correction) => sum + correction.marks, 0);
	const pendingMarks = corrections.reduce((sum, correction) => sum + (correction.score === null ? correction.marks : 0), 0);
	const confidenceCalibration = {
		confidentCorrect: 0,
		confidentIncorrect: 0,
		cautiousCorrect: 0,
		cautiousIncorrect: 0,
		uncertain: 0,
		unrated: 0,
	};
	for (const correction of corrections) {
		if (correction.score === null) continue;
		if (correction.confidence === null) confidenceCalibration.unrated += 1;
		else if (correction.confidence >= 4) {
			if (correction.score === 1) confidenceCalibration.confidentCorrect += 1;
			else confidenceCalibration.confidentIncorrect += 1;
		} else if (correction.confidence <= 2) {
			if (correction.score === 1) confidenceCalibration.cautiousCorrect += 1;
			else confidenceCalibration.cautiousIncorrect += 1;
		} else confidenceCalibration.uncertain += 1;
	}
	return {
		earned,
		possible,
		pendingMarks,
		percentage: possible === 0 ? 0 : Math.round((earned / possible) * 100),
		confidenceCalibration,
		corrections,
	};
}

async function assignmentVideo(env: Env, templateId: string): Promise<AssignmentVideoResource | null> {
	return env.DB.prepare(
		`SELECT youtube_video_id AS youtubeVideoId,
		        video_title AS videoTitle,
		        channel_title AS channelTitle,
		        minimum_height AS minimumHeight
		 FROM assignment_video_resources
		 WHERE template_id = ? AND active = 1`,
	)
		.bind(templateId)
		.first<AssignmentVideoResource>();
}

async function assignmentPayload(env: Env, assignment: AssignmentRecord): Promise<Record<string, unknown>> {
	const [questions, totalRow, video] = await Promise.all([
		assignmentQuestions(env, assignment.id),
		env.DB.prepare(
			`SELECT COUNT(*) AS total
			 FROM assignment_templates
			 WHERE class_level = ? AND subject = ? AND active = 1 AND review_status = 'reviewed'`,
		)
			.bind(assignment.classLevel, assignment.subject)
			.first<{ total: number }>(),
		assignmentVideo(env, assignment.templateId),
	]);
	if (!video) throw new Error(`Missing video resource for assignment template ${assignment.templateId}.`);
	if (!/^[A-Za-z0-9_-]{11}$/.test(video.youtubeVideoId) || video.minimumHeight < 720) {
		throw new Error(`Invalid video resource for assignment template ${assignment.templateId}.`);
	}
	const totalModules = totalRow?.total ?? 0;
	const hasWrittenQuestions = questions.some((question) => question.type === 'short_response' || question.type === 'long_response');
	const instructionParts: string[] = [];
	if (hasWrittenQuestions) {
		instructionParts.push('Answer both multiple-choice questions and write the short and long responses.');
		instructionParts.push('After submission, compare your writing with the model answer and self-check each marking criterion honestly.');
	} else {
		instructionParts.push('Answer every question, save as you go, and submit only when you are ready.');
	}
	const payload: Record<string, unknown> = {
		id: assignment.id,
		sequence: assignment.sequence,
		totalModules,
		courseComplete: assignment.sequence === totalModules,
		classLevel: assignment.classLevel,
		subject: assignment.subject,
		title: assignment.title,
		instructions: instructionParts.join(' '),
		estimatedMinutes: assignment.estimatedMinutes,
		status: assignment.status,
		video: {
			id: video.youtubeVideoId,
			title: video.videoTitle,
			channel: video.channelTitle,
			watchUrl: `https://www.youtube.com/watch?v=${video.youtubeVideoId}`,
			embedUrl: `https://www.youtube-nocookie.com/embed/${video.youtubeVideoId}?rel=0`,
			minimumHeight: video.minimumHeight,
		},
		lesson: {
			title: assignment.moduleTitle,
			overview: assignment.overview,
			keyPoints: parseStoredJson<string[]>(assignment.keyPointsJson),
			workedExample: parseStoredJson<Record<string, unknown>>(assignment.workedExampleJson),
			practiceAdvice: assignment.practiceAdvice,
		},
		questions: questions.map((question) => ({
			id: question.id,
			type: question.type,
			prompt: question.prompt,
			options: question.optionsJson ? parseStoredJson<unknown>(question.optionsJson) : null,
			requiresRoughWork: question.requiresRoughWork === 1,
			marks: question.marks,
			position: question.position,
			...(question.responseJson
				? {
						response: {
							answer: parseStoredJson<unknown>(question.responseJson),
							confidence: question.confidence,
						},
					}
				: {}),
		})),
	};
	if (assignment.status === 'submitted' || assignment.status === 'reviewed') {
		payload.result = await resultForAssignment(env, assignment.id);
	}
	return payload;
}

async function createAssignment(env: Env, studentId: string, template: LearningTemplate): Promise<AssignmentRecord | null> {
	const assignmentId = crypto.randomUUID();
	const assignedFor = new Date().toISOString().slice(0, 10);
	await env.DB.prepare(
		`INSERT OR IGNORE INTO assignments
		   (id, student_id, assigned_for, status, estimated_minutes, template_id)
		 VALUES (?, ?, ?, 'assigned', ?, ?)`,
	)
		.bind(assignmentId, studentId, assignedFor, template.estimatedMinutes, template.templateId)
		.run();

	const existing = await env.DB.prepare(`SELECT id FROM assignments WHERE student_id = ? AND template_id = ?`)
		.bind(studentId, template.templateId)
		.first<{ id: string }>();
	if (!existing) return null;

	await env.DB.prepare(
		`INSERT OR IGNORE INTO assignment_items (assignment_id, question_id, position)
		 SELECT ?, question_id, position
		 FROM assignment_template_items
		 WHERE template_id = ?`,
	)
		.bind(existing.id, template.templateId)
		.run();
	return assignmentRecord(env, studentId, existing.id);
}

async function latestAssignmentForStudent(env: Env, studentId: string, subject?: string | null): Promise<AssignmentRecord | null> {
	// Scoped to the learner's current class: after a class change, an open assignment
	// from the previous class must never be served as the current chapter.
	const row = await env.DB.prepare(
		`SELECT assignments.id
		 FROM assignments
		 JOIN assignment_templates ON assignment_templates.id = assignments.template_id
		 JOIN student_profiles ON student_profiles.user_id = assignments.student_id
		 WHERE assignments.student_id = ?
		   AND assignment_templates.class_level = student_profiles.class_level
		   AND (? IS NULL OR assignment_templates.subject = ?)
		 ORDER BY CASE WHEN assignments.status IN ('assigned', 'in_progress') THEN 0 ELSE 1 END,
		          assignment_templates.sequence DESC
		 LIMIT 1`,
	)
		.bind(studentId, subject ?? null, subject ?? null)
		.first<{ id: string }>();
	return row ? assignmentRecord(env, studentId, row.id) : null;
}

async function currentLearning(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const subject = await resolveSubject(request, env, user.id);
	if (!subject) return json({ error: 'not_found', message: 'No reviewed learning assignment is available for this class yet.' }, 404);
	// When the calendar names a chapter for today, serve that exact chapter. A
	// previous submission or an off-schedule open assignment must not displace it.
	const planned = await todaysTemplateIds(env as PlanEnv, user.id);
	const templateId = planned.get(subject);
	let assignment: AssignmentRecord | null = null;
	if (templateId) {
		const template = await templateForStudent(env, user.id, templateId);
		if (template) assignment = await createAssignment(env, user.id, template);
	}
	if (!assignment) assignment = await latestAssignmentForStudent(env, user.id, subject);
	if (!assignment) {
		const template = await reviewedTemplateForStudent(env, user.id, 0, subject);
		if (!template) return json({ error: 'not_found', message: 'No reviewed learning assignment is available for this subject yet.' }, 404);
		assignment = await createAssignment(env, user.id, template);
	}
	if (!assignment) return json({ error: 'internal_error', message: 'The assignment could not be prepared.' }, 500);
	return json({ assignment: await assignmentPayload(env, assignment) });
}

async function learningHistory(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const exercises = await env.DB.prepare(
		`SELECT assignments.id,
		        assignment_templates.title,
		        assignment_templates.subject,
		        assignment_templates.sequence,
		        assignments.submitted_at AS submittedAt,
		        COUNT(attempts.id) AS possible,
		        COALESCE(SUM(COALESCE(attempts.final_score, attempts.objective_score, 0)), 0) AS earned
		 FROM assignments
		 JOIN assignment_templates ON assignment_templates.id = assignments.template_id
		 JOIN student_profiles ON student_profiles.user_id = assignments.student_id
		 LEFT JOIN attempts ON attempts.assignment_id = assignments.id
		 WHERE assignments.student_id = ?
		   AND assignments.status IN ('submitted', 'reviewed')
		   AND assignment_templates.class_level = student_profiles.class_level
		 GROUP BY assignments.id, assignment_templates.id
		 ORDER BY assignments.submitted_at DESC, assignments.created_at DESC`,
	)
		.bind(user.id)
		.all<{
			id: string;
			title: string;
			subject: string;
			sequence: number;
			submittedAt: string;
			possible: number;
			earned: number;
		}>();

	return json({
		exercises: exercises.results.map((exercise) => ({
			...exercise,
			percentage: exercise.possible === 0 ? 0 : Math.round((exercise.earned / exercise.possible) * 100),
		})),
	});
}

async function learningHistoryDetail(request: Request, env: Env, assignmentId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const assignment = await assignmentRecord(env, user.id, assignmentId);
	if (!assignment || (assignment.status !== 'submitted' && assignment.status !== 'reviewed')) {
		return json({ error: 'not_found', message: 'That completed exercise was not found.' }, 404);
	}
	return json({ assignment: await assignmentPayload(env, assignment) });
}

async function learningRoadmaps(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const result = await env.DB.prepare(
		`SELECT assignment_templates.sequence,
		        assignment_templates.subject,
		        assignment_templates.title,
		        assignments.id AS assignmentId,
		        COALESCE(assignments.status, 'not_started') AS status,
		        COALESCE(scores.possible, 0) AS possible,
		        COALESCE(scores.earned, 0) AS earned
		 FROM student_profiles
		 JOIN assignment_templates ON assignment_templates.class_level = student_profiles.class_level
		 JOIN learning_modules ON learning_modules.id = assignment_templates.module_id
		 JOIN curriculum_topics ON curriculum_topics.id = learning_modules.topic_id
		 LEFT JOIN assignments
		   ON assignments.template_id = assignment_templates.id
		  AND assignments.student_id = student_profiles.user_id
		 LEFT JOIN (
		   SELECT assignment_id,
		          COUNT(*) AS possible,
		          SUM(COALESCE(final_score, objective_score, 0)) AS earned
		   FROM attempts
		   GROUP BY assignment_id
		 ) scores ON scores.assignment_id = assignments.id
		 WHERE student_profiles.user_id = ?
		   AND assignment_templates.active = 1
		   AND assignment_templates.review_status = 'reviewed'
		   AND learning_modules.review_status = 'reviewed'
		   AND curriculum_topics.review_status = 'reviewed'
		   AND (curriculum_topics.board IS NULL OR lower(curriculum_topics.board) = lower(student_profiles.board))
		   AND (curriculum_topics.exam_year IS NULL OR curriculum_topics.exam_year = student_profiles.exam_year)
		 ORDER BY assignment_templates.subject, assignment_templates.sequence`,
	)
		.bind(user.id)
		.all<{
			sequence: number;
			subject: string;
			title: string;
			assignmentId: string | null;
			status: string;
			possible: number;
			earned: number;
		}>();
	if (result.results.length === 0) return json({ error: 'not_found', message: 'No reviewed learning roadmap is available.' }, 404);

	const grouped = new Map<string, typeof result.results>();
	for (const row of result.results) {
		const modules = grouped.get(row.subject) ?? [];
		modules.push(row);
		grouped.set(row.subject, modules);
	}
	const tracks = [...grouped.entries()].map(([subject, modules]) => {
		const submitted = modules.filter((module) => module.status === 'submitted' || module.status === 'reviewed');
		const attempted = submitted.length;
		const mastered = submitted.filter((module) => module.possible > 0 && module.earned / module.possible >= 0.8).length;
		const current = modules.find((module) => module.status === 'assigned' || module.status === 'in_progress');
		const firstPending = current ?? modules.find((module) => module.status === 'not_started');
		return {
			subject,
			total: modules.length,
			completed: attempted,
			attempted,
			mastered,
			current: firstPending ? { sequence: firstPending.sequence, title: firstPending.title } : null,
			modules: modules.map(({ sequence, title, status, possible, earned }) => ({
				sequence,
				title,
				status,
				percentage: possible === 0 ? null : Math.round((earned / possible) * 100),
				mastered: possible > 0 && earned / possible >= 0.8,
			})),
		};
	});
	return json({ tracks });
}

async function nextLearning(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const subject = await resolveSubject(request, env, user.id);
	if (!subject) return json({ error: 'not_found', message: 'Open the first chapter before continuing.' }, 404);
	const current = await latestAssignmentForStudent(env, user.id, subject);
	if (!current) return json({ error: 'not_found', message: 'Open the first chapter before continuing.' }, 404);
	if (current.status !== 'submitted' && current.status !== 'reviewed') {
		return json({ error: 'current_not_submitted', message: 'Submit the current chapter before opening the next one.' }, 409);
	}
	const template = await reviewedTemplateForStudent(env, user.id, current.sequence, subject);
	if (!template) return json({ error: 'course_complete', message: 'Every reviewed chapter in this course is complete.' }, 409);
	const assignment = await createAssignment(env, user.id, template);
	if (!assignment) return json({ error: 'internal_error', message: 'The next chapter could not be prepared.' }, 500);
	return json({ assignment: await assignmentPayload(env, assignment) });
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function requestObject(request: Request): Promise<Record<string, unknown> | null> {
	try {
		const value: unknown = await request.json();
		return isObject(value) ? value : null;
	} catch {
		return null;
	}
}

function validAnswer(type: string, answer: unknown, optionsJson: string | null): answer is Record<string, unknown> {
	if (!isObject(answer)) return false;
	if (type === 'numeric')
		return (
			typeof answer.value === 'number' && Number.isFinite(answer.value) && (answer.unit === undefined || typeof answer.unit === 'string')
		);
	if (type === 'single_choice') {
		if (typeof answer.choice !== 'string') return false;
		const options = optionsJson ? parseStoredJson<Array<{ id: string }>>(optionsJson) : [];
		return options.some((option) => option.id === answer.choice);
	}
	if (type === 'multiple_select') {
		if (!Array.isArray(answer.choices) || answer.choices.length === 0) return false;
		const options = optionsJson ? parseStoredJson<Array<{ id: string }>>(optionsJson) : [];
		return answer.choices.every((choice) => typeof choice === 'string' && options.some((option) => option.id === choice));
	}
	if (type === 'matching') {
		if (!isObject(answer.pairs)) return false;
		return Object.values(answer.pairs).every((value) => typeof value === 'string');
	}
	if (type === 'short_response' || type === 'long_response') {
		if (typeof answer.text !== 'string') return false;
		const length = answer.text.trim().length;
		const minimum = 5;
		const maximum = type === 'short_response' ? 600 : 4000;
		return length >= minimum && length <= maximum;
	}
	return false;
}

async function saveResponse(request: Request, env: Env, assignmentId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const assignment = await env.DB.prepare(`SELECT id, status FROM assignments WHERE id = ? AND student_id = ?`)
		.bind(assignmentId, user.id)
		.first<{ id: string; status: string }>();
	if (!assignment) return json({ error: 'not_found', message: 'Assignment not found.' }, 404);
	if (assignment.status === 'submitted' || assignment.status === 'reviewed') {
		return json({ error: 'already_submitted', message: 'Submitted work cannot be changed.' }, 409);
	}

	const body = await requestObject(request);
	if (!body || typeof body.questionId !== 'string') {
		return json({ error: 'invalid_request', message: 'A question id and answer are required.' }, 400);
	}
	const question = await env.DB.prepare(
		`SELECT questions.question_type AS type, questions.options_json AS optionsJson
		 FROM assignment_items
		 JOIN questions ON questions.id = assignment_items.question_id
		 WHERE assignment_items.assignment_id = ?
		   AND questions.id = ?
		   AND questions.review_status = 'reviewed'`,
	)
		.bind(assignmentId, body.questionId)
		.first<{ type: string; optionsJson: string | null }>();
	if (!question) return json({ error: 'not_found', message: 'Question not found in this assignment.' }, 404);
	if (!validAnswer(question.type, body.answer, question.optionsJson)) {
		return json({ error: 'invalid_answer', message: 'The answer format is not valid for this question.' }, 400);
	}
	const confidence = body.confidence;
	if (confidence !== undefined && (!Number.isInteger(confidence) || (confidence as number) < 1 || (confidence as number) > 5)) {
		return json({ error: 'invalid_confidence', message: 'Confidence must be a whole number from 1 to 5.' }, 400);
	}
	const elapsedSeconds = body.elapsedSeconds;
	if (elapsedSeconds !== undefined && (!Number.isInteger(elapsedSeconds) || (elapsedSeconds as number) < 0)) {
		return json({ error: 'invalid_elapsed_time', message: 'Elapsed time must be a non-negative whole number.' }, 400);
	}

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO assignment_responses
			   (assignment_id, question_id, answer_json, confidence, elapsed_seconds, updated_at)
			 VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
			 ON CONFLICT (assignment_id, question_id) DO UPDATE SET
			   answer_json = excluded.answer_json,
			   confidence = excluded.confidence,
			   elapsed_seconds = excluded.elapsed_seconds,
			   updated_at = CURRENT_TIMESTAMP`,
		).bind(assignmentId, body.questionId, JSON.stringify(body.answer), confidence ?? null, elapsedSeconds ?? null),
		env.DB.prepare(
			`UPDATE assignments
			 SET status = 'in_progress', started_at = COALESCE(started_at, CURRENT_TIMESTAMP)
			 WHERE id = ? AND student_id = ? AND status IN ('assigned', 'in_progress')`,
		).bind(assignmentId, user.id),
	]);
	return json({ saved: true });
}

function scoreAnswer(type: string, expectedJson: string, actualJson: string): number | null {
	const expected = parseStoredJson<Record<string, unknown>>(expectedJson);
	const actual = parseStoredJson<Record<string, unknown>>(actualJson);
	if (type === 'single_choice') return expected.choice === actual.choice ? 1 : 0;
	if (type === 'numeric') return scoreNumeric(expected as Parameters<typeof scoreNumeric>[0], actual as Parameters<typeof scoreNumeric>[1]);
	if (type === 'multiple_select')
		return scoreMultipleSelect(expected as Parameters<typeof scoreMultipleSelect>[0], actual as Parameters<typeof scoreMultipleSelect>[1]);
	if (type === 'matching')
		return scoreMatching(expected as Parameters<typeof scoreMatching>[0], actual as Parameters<typeof scoreMatching>[1]);
	// Constructed responses are never auto-scored: the learner self-checks them
	// against the visible model answer and criteria after submission.
	if (type === 'short_response' || type === 'long_response') return null;
	return 0;
}

type MasteryAttempt = { type: string; score: number | null; marks: number };

/**
 * Mastery evidence only counts items whose final score is already known:
 *   - objective questions (MCQ, numeric, matching) have a score at submission
 *   - written questions count once the learner has self-checked them
 * Un-self-checked written questions stay out of the ratio so they do not
 * read as wrong answers before the learner has reflected on the model answer.
 */
function computeMasteryState(
	attempted: MasteryAttempt[],
	fallbackEarned: number,
	fallbackPossible: number,
): 'practised' | 'developing' | 'needs_review' {
	const scored = attempted.filter((question) => question.score !== null);
	const scoredEarned = scored.reduce((sum, question) => sum + (question.score ?? 0) * question.marks, 0);
	const scoredPossible = scored.reduce((sum, question) => sum + question.marks, 0);
	const ratio = scoredPossible === 0 ? (fallbackPossible === 0 ? 0 : fallbackEarned / fallbackPossible) : scoredEarned / scoredPossible;
	return ratio >= 0.8 ? 'practised' : ratio >= 0.5 ? 'developing' : 'needs_review';
}

async function submitAssignment(request: Request, env: Env, assignmentId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const assignment = await assignmentRecord(env, user.id, assignmentId);
	if (!assignment) return json({ error: 'not_found', message: 'Assignment not found.' }, 404);
	if (assignment.status === 'submitted' || assignment.status === 'reviewed') {
		return json({ result: await resultForAssignment(env, assignment.id) });
	}

	const questions = await env.DB.prepare(
		`SELECT questions.id,
		        questions.question_type AS type,
		        questions.answer_json AS answerJson,
		        questions.marks AS marks,
		        assignment_responses.answer_json AS responseJson,
		        assignment_responses.confidence,
		        assignment_responses.elapsed_seconds AS elapsedSeconds,
		        questions.topic_id AS topicId
		   FROM assignment_items
		   JOIN questions ON questions.id = assignment_items.question_id
		   LEFT JOIN assignment_responses
		     ON assignment_responses.assignment_id = assignment_items.assignment_id
		    AND assignment_responses.question_id = assignment_items.question_id
		  WHERE assignment_items.assignment_id = ?
		    AND questions.review_status = 'reviewed'
		  ORDER BY assignment_items.position`,
	)
		.bind(assignment.id)
		.all<SubmissionQuestion & { marks: number }>();
	if (questions.results.length === 0 || questions.results.some((question) => question.responseJson === null)) {
		return json({ error: 'incomplete_assignment', message: 'Answer every question before submitting.' }, 409);
	}

	const attempted = questions.results.map((question) => ({
		...question,
		attemptId: crypto.randomUUID(),
		score: scoreAnswer(question.type, question.answerJson, question.responseJson),
	}));
	const statements = attempted.map((question) =>
		env.DB.prepare(
			`INSERT INTO attempts
			   (id, assignment_id, question_id, answer_json, objective_score, final_score, confidence, elapsed_seconds)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		).bind(
			question.attemptId,
			assignment.id,
			question.id,
			question.responseJson,
			question.score,
			question.score,
			question.confidence,
			question.elapsedSeconds,
		),
	);
	const earned = attempted.reduce((sum, question) => sum + (question.score ?? 0) * question.marks, 0);
	const possibleMarks = attempted.reduce((sum, question) => sum + question.marks, 0);
	const masteryState = computeMasteryState(attempted, earned, possibleMarks);
	statements.push(
		env.DB.prepare(
			`UPDATE assignments
			 SET status = 'submitted', submitted_at = CURRENT_TIMESTAMP
			 WHERE id = ? AND student_id = ? AND status IN ('assigned', 'in_progress')`,
		).bind(assignment.id, user.id),
		env.DB.prepare(
			`INSERT INTO mastery_events (id, student_id, topic_id, state, evidence_attempt_id)
			 VALUES (?, ?, ?, ?, ?)`,
		).bind(crypto.randomUUID(), user.id, attempted[0].topicId, masteryState, attempted[0].attemptId),
	);
	await env.DB.batch(statements);
	await awardSubmissionXp(env as HeroEnv, user.id, assignment.id);
	// Finishing a chapter changes the outstanding work, so the calendar is rebuilt
	// around what is left. A failure here must not lose the submission.
	let rescheduled = false;
	try {
		await reschedulePlan(env as PlanEnv, user.id, 'roll_forward');
		rescheduled = true;
	} catch (error) {
		console.error('study plan reschedule failed after submission', error);
	}
	return json({ result: await resultForAssignment(env, assignment.id), rescheduled });
}

/**
 * Learner self-check for constructed-response questions: after submitting, the
 * learner compares their written answer with the visible model answer and
 * marking criteria and selects the criteria genuinely covered. The awarded
 * fraction is stored as the attempt's final score; nothing is auto-judged.
 */
async function selfCheckAssignment(request: Request, env: Env, assignmentId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const assignment = await assignmentRecord(env, user.id, assignmentId);
	if (!assignment) return json({ error: 'not_found', message: 'Assignment not found.' }, 404);
	if (assignment.status !== 'submitted' && assignment.status !== 'reviewed') {
		return json({ error: 'not_submitted', message: 'Self-check becomes available after the chapter is submitted.' }, 409);
	}

	const body = await requestObject(request);
	const answers = body?.answers;
	if (!Array.isArray(answers) || answers.length === 0) {
		return json({ error: 'invalid_request', message: 'A list of self-check answers is required.' }, 400);
	}

	const questions = await env.DB.prepare(
		`SELECT questions.id,
		        questions.question_type AS type,
		        questions.answer_json AS answerJson,
		        questions.marks AS marks,
		        questions.topic_id AS topicId
		   FROM assignment_items
		   JOIN questions ON questions.id = assignment_items.question_id
		  WHERE assignment_items.assignment_id = ?`,
	)
		.bind(assignmentId)
		.all<{ id: string; type: string; answerJson: string; marks: number; topicId: string }>();
	const byId = new Map(questions.results.map((row) => [row.id, row]));

	const statements: D1PreparedStatement[] = [];
	const seen = new Set<string>();
	for (const entry of answers) {
		if (!isObject(entry) || typeof entry.questionId !== 'string' || !Array.isArray(entry.criteria)) {
			return json({ error: 'invalid_request', message: 'Each self-check needs a question id and its selected criteria.' }, 400);
		}
		const question = byId.get(entry.questionId);
		if (!question || (question.type !== 'short_response' && question.type !== 'long_response')) {
			return json({ error: 'invalid_answer', message: 'Self-check applies only to written-answer questions.' }, 400);
		}
		if (seen.has(entry.questionId)) {
			return json({ error: 'invalid_request', message: 'Each written question may be self-checked once.' }, 400);
		}
		seen.add(entry.questionId);
		const scheme = parseStoredJson<Record<string, unknown>>(question.answerJson);
		const criteria = Array.isArray(scheme.criteria) ? (scheme.criteria as Array<Record<string, unknown>>) : [];
		const criterionMarks = new Map(criteria.map((criterion) => [String(criterion.id), Number(criterion.marks ?? 1)]));
		const selected = new Set<string>();
		let awarded = 0;
		for (const id of entry.criteria) {
			if (typeof id !== 'string' || !criterionMarks.has(id)) {
				return json({ error: 'invalid_answer', message: 'That marking criterion does not belong to this question.' }, 400);
			}
			if (selected.has(id)) continue;
			selected.add(id);
			awarded += criterionMarks.get(id) ?? 0;
		}
		const total = [...criterionMarks.values()].reduce((sum, marks) => sum + marks, 0);
		const score = total > 0 ? Math.max(0, Math.min(1, awarded / total)) : 0;
		statements.push(
			env.DB.prepare(`UPDATE attempts SET final_score = ? WHERE assignment_id = ? AND question_id = ?`).bind(
				score,
				assignmentId,
				entry.questionId,
			),
		);
	}
	// Mastery should track the latest self-checked score, not only the score at
	// submission. Re-derive mastery from every scored attempt for this assignment
	// and persist a fresh mastery event keyed to the chapter's topic.
	const scoredAttempts = await env.DB.prepare(
		`SELECT questions.question_type AS type,
		        questions.marks AS marks,
		        attempts.final_score AS finalScore,
		        attempts.objective_score AS objectiveScore
		   FROM assignment_items
		   JOIN questions ON questions.id = assignment_items.question_id
		   LEFT JOIN attempts
		     ON attempts.assignment_id = assignment_items.assignment_id
		    AND attempts.question_id = assignment_items.question_id
		  WHERE assignment_items.assignment_id = ?`,
	)
		.bind(assignmentId)
		.all<{ type: string; marks: number; finalScore: number | null; objectiveScore: number | null }>();
	const masteryInputs = scoredAttempts.results.map((row) => ({
		type: row.type,
		marks: row.marks,
		score: row.finalScore ?? row.objectiveScore ?? null,
	}));
	const topicId = questions.results[0]?.topicId ?? null;
	if (topicId) {
		const fallbackEarned = masteryInputs.reduce((sum, question) => sum + (question.score ?? 0) * question.marks, 0);
		const fallbackPossible = masteryInputs.reduce((sum, question) => sum + question.marks, 0);
		const masteryState = computeMasteryState(masteryInputs, fallbackEarned, fallbackPossible);
		statements.push(
			env.DB.prepare(
				`INSERT INTO mastery_events (id, student_id, topic_id, state, evidence_attempt_id)
				 VALUES (?, ?, ?, ?, NULL)`,
			).bind(crypto.randomUUID(), user.id, topicId, masteryState),
		);
	}
	await env.DB.batch(statements);
	return json({ result: await resultForAssignment(env, assignmentId) });
}

async function studentProgress(request: Request, env: Env, studentId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = parentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const student = await env.DB.prepare(
		`SELECT users.id, users.display_name AS displayName
		 FROM parent_students
		 JOIN users ON users.id = parent_students.student_id
		 WHERE parent_students.parent_id = ?
		   AND parent_students.student_id = ?
		   AND users.active = 1`,
	)
		.bind(user.id, studentId)
		.first<{ id: string; displayName: string }>();
	if (!student) return json({ error: 'not_found', message: 'Learner not found.' }, 404);

	const assignments = await env.DB.prepare(
		`SELECT assignments.id,
		        assignments.status,
		        assignments.assigned_for AS assignedFor,
		        assignments.submitted_at AS submittedAt,
		        assignment_templates.title,
		        assignment_templates.subject,
		        COALESCE(SUM(CASE WHEN attempts.id IS NOT NULL THEN questions.marks ELSE 0 END), 0) AS possible,
		        COALESCE(SUM(COALESCE(attempts.final_score, attempts.objective_score, 0) * questions.marks), 0) AS earned,
		        COALESCE(SUM(CASE
		            WHEN questions.question_type IN ('short_response', 'long_response')
		                 AND (attempts.final_score IS NULL AND attempts.objective_score IS NULL)
		            THEN questions.marks ELSE 0 END), 0) AS pending
		 FROM assignments
		 JOIN assignment_templates ON assignment_templates.id = assignments.template_id
		 LEFT JOIN attempts ON attempts.assignment_id = assignments.id
		 LEFT JOIN questions ON questions.id = attempts.question_id
		 WHERE assignments.student_id = ?
		 GROUP BY assignments.id, assignment_templates.id
		 ORDER BY assignments.created_at DESC`,
	)
		.bind(studentId)
		.all<{
			id: string;
			status: string;
			assignedFor: string;
			submittedAt: string | null;
			title: string;
			subject: string;
			possible: number;
			earned: number;
			pending: number;
		}>();

	const payload = await Promise.all(
		assignments.results.map(async (assignment) => {
			const evidence =
				assignment.status === 'submitted' || assignment.status === 'reviewed'
					? ((await resultForAssignment(env, assignment.id)).corrections as unknown[])
					: [];
			const gradedPossible = Math.max(0, assignment.possible - assignment.pending);
			return {
				...assignment,
				percentage: gradedPossible === 0 ? null : Math.round((assignment.earned / gradedPossible) * 100),
				evidence,
			};
		}),
	);
	return json({ student, assignments: payload });
}

async function linkedLearner(env: Env, parentId: string, learnerId: string): Promise<StudentSummary | null> {
	return env.DB.prepare(
		`SELECT users.id,
		        users.display_name AS displayName,
		        student_profiles.class_level AS classLevel,
		        student_profiles.board,
		        student_profiles.exam_year AS examYear
		 FROM parent_students
		 JOIN users ON users.id = parent_students.student_id
		 JOIN student_profiles ON student_profiles.user_id = users.id
		 WHERE parent_students.parent_id = ? AND parent_students.student_id = ? AND users.active = 1`,
	)
		.bind(parentId, learnerId)
		.first<StudentSummary>();
}

async function parentLearnerHero(request: Request, env: Env, learnerId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = parentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	const learner = await linkedLearner(env, user.id, learnerId);
	if (!learner) return json({ error: 'forbidden', message: 'This learner is not linked to your account.' }, 403);
	return json({ learner, hero: await heroSummary(env as HeroEnv, learnerId) });
}

async function parentAddHeroReward(request: Request, env: Env, learnerId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = parentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	const learner = await linkedLearner(env, user.id, learnerId);
	if (!learner) return json({ error: 'forbidden', message: 'This learner is not linked to your account.' }, 403);
	const body = await requestObject(request);
	const title = typeof body?.title === 'string' ? body.title.trim() : '';
	const xpRequired = body?.xpRequired;
	if (title.length < 3 || title.length > 100) {
		return json({ error: 'invalid_title', message: 'Use a reward title between 3 and 100 characters.' }, 400);
	}
	if (!Number.isInteger(xpRequired) || (xpRequired as number) < 0 || (xpRequired as number) > 100000) {
		return json({ error: 'invalid_xp', message: 'XP required must be a whole number from 0 to 100000.' }, 400);
	}
	await addHeroReward(env as HeroEnv, learnerId, user.id, title, xpRequired as number);
	return json({ learner, hero: await heroSummary(env as HeroEnv, learnerId) }, 201);
}

async function parentExcuseHeroDay(request: Request, env: Env, learnerId: string, date: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = parentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	const learner = await linkedLearner(env, user.id, learnerId);
	if (!learner) return json({ error: 'forbidden', message: 'This learner is not linked to your account.' }, 403);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00.000Z`))) {
		return json({ error: 'invalid_date', message: 'Use a valid calendar date.' }, 400);
	}
	const body = await requestObject(request);
	const reasons = ['school_exam', 'illness', 'travel', 'rest', 'other'] as const;
	const reason = body?.reason;
	if (typeof reason !== 'string' || !reasons.includes(reason as (typeof reasons)[number])) {
		return json({ error: 'invalid_reason', message: 'Choose school exam, illness, travel, rest, or other.' }, 400);
	}
	const note = typeof body?.note === 'string' ? body.note.trim() : '';
	if (note.length > 200) return json({ error: 'invalid_note', message: 'Keep the note to 200 characters or fewer.' }, 400);
	await markExcusedDay(env as HeroEnv, learnerId, user.id, date, reason as (typeof reasons)[number], note || null);
	return json({ learner, hero: await heroSummary(env as HeroEnv, learnerId) });
}

function planDenied(user: SessionUser | null): Response | null {
	const denied = parentOnly(user);
	if (denied) return denied;
	return null;
}

async function parentLearnerPlan(request: Request, env: Env, learnerId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = planDenied(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const learner = await linkedLearner(env, user.id, learnerId);
	if (!learner) return json({ error: 'forbidden', message: 'This learner is not linked to your account.' }, 403);

	const view = await ensureFreshPlan(env as PlanEnv, learnerId);
	return json({ learner, ...view });
}

async function updateStudySettings(request: Request, env: Env, learnerId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = planDenied(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const learner = await linkedLearner(env, user.id, learnerId);
	if (!learner) return json({ error: 'forbidden', message: 'This learner is not linked to your account.' }, 403);

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'invalid_body', message: 'A JSON body is required.' }, 400);
	}
	const { settings, error } = validateSettings(body);
	if (!settings) return json({ error: 'invalid_settings', message: error ?? 'The study settings are not valid.' }, 400);

	await saveSettings(env as PlanEnv, learnerId, user.id, settings);
	const hadPlan = await env.DB.prepare(`SELECT 1 AS present FROM study_plans WHERE student_id = ? AND active = 1`)
		.bind(learnerId)
		.first<{ present: number }>();
	const view = await reschedulePlan(env as PlanEnv, learnerId, hadPlan ? 'hours_changed' : 'initial', settings);
	return json({ learner, ...view });
}

async function rescheduleParentPlan(request: Request, env: Env, learnerId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = planDenied(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const learner = await linkedLearner(env, user.id, learnerId);
	if (!learner) return json({ error: 'forbidden', message: 'This learner is not linked to your account.' }, 403);

	const view = await reschedulePlan(env as PlanEnv, learnerId, 'manual');
	return json({ learner, ...view });
}

async function parentExercises(request: Request, env: Env, learnerId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = planDenied(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const learner = await linkedLearner(env, user.id, learnerId);
	if (!learner) return json({ error: 'forbidden', message: 'This learner is not linked to your account.' }, 403);

	const url = new URL(request.url);
	const subject = url.searchParams.get('subject');
	const sequence = Number(url.searchParams.get('sequence'));
	if (!subject || !Number.isInteger(sequence) || sequence < 1) {
		return json({ error: 'invalid_request', message: 'A subject and a chapter number are required.' }, 400);
	}

	const exercise = await exerciseForParent(env as PlanEnv, learnerId, subject, sequence);
	if (!exercise) return json({ error: 'not_found', message: 'No reviewed exercise matches that subject and chapter.' }, 404);
	return json({ learner, exercise });
}

async function learnerPlan(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	const view = (await ensureFreshPlan(env as PlanEnv, user.id)) as Awaited<ReturnType<typeof ensureFreshPlan>>;
	const today = istToday();
	const day = view.plan.days.find((candidate) => candidate.date === today);
	return json({
		plan: {
			revision: view.plan.revision,
			startDate: view.plan.startDate,
			endDate: view.plan.endDate,
			days: view.plan.days,
		},
		today: day ?? { date: today, capacityMinutes: 0, allocatedMinutes: 0, entries: [] },
		warmup: { active: isWarmupDay(today), date: WARMUP_DATE, planStartsOn: PLAN_START_DATE },
	});
}

/**
 * Warmup day (30 November 2026): light, unscored exercises instead of
 * scheduled chapters. For each subject the learner carries, the learner gets a
 * few questions from their most recently submitted chapter (revision) or, if
 * nothing is submitted yet in that subject, from the first chapter waiting in
 * the new plan (preview). Nothing is persisted and no curriculum is consumed.
 */
async function warmupExercises(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	if (!isWarmupDay(istToday())) {
		return json({ error: 'not_warmup_day', message: 'Warmup exercises are only available on the warmup day.' }, 404);
	}

	const pending = (await pendingChapters(env as PlanEnv, user.id)) as unknown as Array<{
		subject: string;
		templateId: string;
		sequence: number;
		title: string;
	}>;
	type SubmittedChapter = { templateId: string; title: string; subject: string; sequence: number };
	type ChapterPick = { subject: string; templateId: string; title: string; sequence: number };

	const exercises: Array<Record<string, unknown>> = [];
	for (const subject of [...new Set(pending.map((chapter) => chapter.subject))].sort().slice(0, 4)) {
		const submitted =
			(await env.DB.prepare(
				`SELECT assignment_templates.id AS templateId,
			        assignment_templates.title,
			        assignment_templates.subject,
			        assignment_templates.sequence
			 FROM assignments
			 JOIN assignment_templates ON assignment_templates.id = assignments.template_id
			 WHERE assignments.student_id = ?
			   AND assignment_templates.subject = ?
			   AND assignments.status IN ('submitted', 'reviewed')
			 ORDER BY COALESCE(assignments.submitted_at, assignments.created_at) DESC
			 LIMIT 1`,
			)
				.bind(user.id, subject)
				.first<SubmittedChapter>()) ?? null;

		const preview = pending.find((chapter) => chapter.subject === subject) ?? null;
		const template: ChapterPick | null = (submitted ?? preview) as ChapterPick | null;
		if (!template) continue;

		const questions = await env.DB.prepare(
			`SELECT questions.id,
			        questions.question_type AS type,
			        questions.prompt,
			        questions.options_json AS optionsJson,
			        questions.answer_json AS answerJson,
			        questions.rationale
			 FROM assignment_template_items
			 JOIN questions ON questions.id = assignment_template_items.question_id
			 WHERE assignment_template_items.template_id = ?
			   AND questions.question_type = 'single_choice'
			 ORDER BY assignment_template_items.position
			 LIMIT 3`,
		)
			.bind(template.templateId)
			.all<{
				id: string;
				type: string;
				prompt: string;
				optionsJson: string | null;
				answerJson: string;
				rationale: string;
			}>();

		if (questions.results.length === 0) continue;

		exercises.push({
			subject,
			mode: submitted ? 'revision' : 'preview',
			chapterTitle: template.title,
			sequence: template.sequence,
			estimatedMinutes: Math.min(15, questions.results.length * 5),
			questions: questions.results.map((question) => ({
				id: question.id,
				type: question.type,
				prompt: question.prompt,
				options: question.optionsJson ? (JSON.parse(question.optionsJson) as unknown) : null,
				correctAnswer: JSON.parse(question.answerJson) as unknown,
				rationale: question.rationale,
			})),
		});
	}

	return json({
		warmup: { date: WARMUP_DATE, planStartsOn: PLAN_START_DATE },
		exercises,
	});
}

async function learnerHero(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	return json({ hero: await heroSummary(env as HeroEnv, user.id) });
}

async function completeLearnerCorrections(request: Request, env: Env, assignmentId: string): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = studentOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	const awardedXp = await completeCorrections(env as HeroEnv, user.id, assignmentId);
	if (awardedXp === null) {
		return json({ error: 'not_found', message: 'No submitted corrections were found for this assignment.' }, 404);
	}
	return json({ awardedXp, hero: await heroSummary(env as HeroEnv, user.id) });
}

function demoOnly(user: SessionUser | null): Response | null {
	if (!user) return json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	if (user.is_demo !== 1) {
		return json({ error: 'forbidden', message: 'This action is available only to the evaluation demo learner.' }, 403);
	}
	return null;
}

async function demoClassesRoute(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = demoOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	return json(await demoState(env as PlanEnv, user.id));
}

async function demoSwitchClass(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = demoOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'invalid_body', message: 'A JSON body is required.' }, 400);
	}
	const payload = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
	const classLevel = payload.classLevel;
	if (typeof classLevel !== 'string' || classLevel.trim().length === 0) {
		return json({ error: 'invalid_request', message: 'A class level is required.' }, 400);
	}
	// Progress is kept by default; startFresh clears the target class first.
	const startFresh = payload.startFresh === true;
	try {
		return json(await switchDemoClass(env as PlanEnv, user.id, classLevel.trim().toUpperCase(), { startFresh }));
	} catch {
		return json({ error: 'unknown_class', message: 'That class has no reviewed content yet.' }, 400);
	}
}

async function demoReset(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	const denied = demoOnly(user);
	if (denied || !user)
		return denied ?? json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	return json(await resetDemoProgress(env as PlanEnv, user.id));
}

type DemoCredentialUser = {
	id: string;
	role: 'parent' | 'student' | 'reviewer';
	display_name: string;
	password_hash: string | null;
};

async function demoCredentialUser(env: Env, identifier: string): Promise<DemoCredentialUser | null> {
	return env.DB.prepare(
		`SELECT id, role, display_name, password_hash
		 FROM users
		 WHERE active = 1 AND is_demo = 1 AND lower(login_identifier) = ?`,
	)
		.bind(identifier)
		.first<DemoCredentialUser>();
}

const MAX_AUTH_BODY_BYTES = 16 * 1024;

async function readJsonBody(request: Request): Promise<{ body: Record<string, unknown> | null; tooLarge: boolean }> {
	const declaredBytes = Number(request.headers.get('content-length'));
	if (Number.isFinite(declaredBytes) && declaredBytes > MAX_AUTH_BODY_BYTES) return { body: null, tooLarge: true };
	try {
		const source = await request.text();
		if (new TextEncoder().encode(source).byteLength > MAX_AUTH_BODY_BYTES) return { body: null, tooLarge: true };
		const parsed: unknown = JSON.parse(source);
		if (typeof parsed !== 'object' || parsed === null) return { body: null, tooLarge: false };
		return { body: parsed as Record<string, unknown>, tooLarge: false };
	} catch {
		return { body: null, tooLarge: false };
	}
}

function textField(body: Record<string, unknown>, key: string): string {
	const value = body[key];
	return typeof value === 'string' ? value.trim() : '';
}

function requireJsonRequest(request: Request): Response | null {
	const mediaType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
	return mediaType === 'application/json'
		? null
		: json({ error: 'unsupported_media_type', message: 'This endpoint accepts application/json only.' }, 415);
}

/**
 * One-time enrolment: sets the demo password, and only while the account has no
 * password yet. The code is single use, so nobody can claim an unenrolled demo
 * account by arriving first.
 */
async function demoEnrol(request: Request, env: Env): Promise<Response> {
	const unsupported = requireJsonRequest(request);
	if (unsupported) return unsupported;
	const parsed = await readJsonBody(request);
	if (parsed.tooLarge) return json({ error: 'payload_too_large', message: 'The request body is too large.' }, 413);
	const { body } = parsed;
	if (!body) return json({ error: 'invalid_body', message: 'A JSON body is required.' }, 400);
	const identifier = textField(body, 'identifier').toLowerCase();
	const enrolmentCode = textField(body, 'code');
	const password = typeof body.password === 'string' ? body.password : '';
	if (!identifier || !enrolmentCode || !password) {
		return json({ error: 'invalid_request', message: 'An identifier, one-time code and password are required.' }, 400);
	}
	const passwordLength = Array.from(password).length;
	if (passwordLength < 12 || passwordLength > 128 || password.trim().length === 0) {
		return json({ error: 'weak_password', message: 'Use a demo password between 12 and 128 characters.' }, 400);
	}
	const scope = `demo-enrol:${identifier}`;
	const throttle = await checkThrottle(env, scope);
	if (throttle.limited) {
		return new Response(JSON.stringify({ error: 'too_many_attempts', message: 'Too many failed attempts. Try again later.' }), {
			status: 429,
			headers: { ...jsonHeaders, 'retry-after': String(throttle.retryAfterSeconds) },
		});
	}

	const user = await demoCredentialUser(env, identifier);
	if (!user || user.password_hash) {
		// Already enrolled, or not a demo account: the same answer either way.
		await recordFailure(env, scope);
		return json({ error: 'enrolment_closed', message: 'This account cannot be enrolled.' }, 403);
	}

	const record = await env.DB.prepare(
		`SELECT id, code_hash
		 FROM demo_enrolment
		 WHERE lower(identifier) = ?
		   AND used_at IS NULL
		   AND created_at > datetime('now', '-24 hours')
		 ORDER BY created_at DESC
		 LIMIT 1`,
	)
		.bind(identifier)
		.first<{ id: string; code_hash: string }>();
	const submitted = await hashEnrolmentCode(enrolmentCode);
	if (!record || record.code_hash !== submitted) {
		await recordFailure(env, scope);
		return json({ error: 'invalid_code', message: 'The one-time code was not accepted.' }, 403);
	}

	await env.DB.batch([
		env.DB.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).bind(await hashPassword(password), user.id),
		env.DB.prepare(`UPDATE demo_enrolment SET used_at = ? WHERE id = ?`).bind(new Date().toISOString(), record.id),
	]);
	await clearFailures(env, scope);
	return json({ enrolled: true });
}

async function demoLogin(request: Request, env: Env): Promise<Response> {
	const unsupported = requireJsonRequest(request);
	if (unsupported) return unsupported;
	const parsed = await readJsonBody(request);
	if (parsed.tooLarge) return json({ error: 'payload_too_large', message: 'The request body is too large.' }, 413);
	const { body } = parsed;
	if (!body) return json({ error: 'invalid_body', message: 'A JSON body is required.' }, 400);
	const identifier = textField(body, 'identifier').toLowerCase();
	const supplied = typeof body.password === 'string' ? body.password : '';
	if (!identifier || !supplied) {
		return json({ error: 'invalid_request', message: 'An identifier and password are required.' }, 400);
	}

	const scope = `demo-login:${identifier}`;
	const throttle = await checkThrottle(env, scope);
	if (throttle.limited) {
		return new Response(
			JSON.stringify({
				error: 'too_many_attempts',
				message: `Too many failed attempts. Try again in ${Math.ceil(throttle.retryAfterSeconds / 60)} minute(s).`,
			}),
			{ status: 429, headers: { ...jsonHeaders, 'retry-after': String(throttle.retryAfterSeconds) } },
		);
	}

	const user = await demoCredentialUser(env, identifier);
	if (!user) {
		await verifyPassword(supplied, null);
		await recordFailure(env, scope);
		return json({ error: 'invalid_credentials', message: 'Those sign-in details were not accepted.' }, 401);
	}
	if (!user.password_hash) {
		await verifyPassword(supplied, null);
		return json({ error: 'enrolment_required', message: 'This demo account has no password yet. Use its one-time enrolment link.' }, 403);
	}

	const accepted = await verifyPassword(supplied, user.password_hash);
	if (!accepted) {
		await recordFailure(env, scope);
		return json({ error: 'invalid_credentials', message: 'Those sign-in details were not accepted.' }, 401);
	}

	await clearFailures(env, scope);
	const cookie = await createSession(env, user.id);
	return new Response(JSON.stringify({ signedIn: true, user: { displayName: user.display_name, role: user.role, demo: true } }), {
		status: 200,
		headers: { ...jsonHeaders, 'set-cookie': cookie },
	});
}

async function demoLogout(request: Request, env: Env): Promise<Response> {
	await revokeSession(env, request);
	return new Response(null, {
		status: 204,
		headers: { ...securityHeaders, 'cache-control': 'no-store', 'set-cookie': clearedSessionCookie() },
	});
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: jsonHeaders,
	});
}

async function boardParity(request: Request, env: Env): Promise<Response> {
	const user = await authenticatedUser(request, env);
	if (!user) return json({ error: 'not_authenticated', message: 'A valid Cloudflare Access session is required.' }, 401);
	if (user.role !== 'parent') return json({ error: 'forbidden', message: 'Parents only.' }, 403);
	const url = new URL(request.url);
	const board = url.searchParams.get('board') ?? 'ICSE';
	const classLevel = url.searchParams.get('class_level') ?? 'X';
	const snapshot = await boardParitySnapshot({ DB: env.DB });
	const topics = snapshot
		.filter((report) => report.board === board)
		.map((report) => ({
			topicId: report.topicId,
			percentage: report.percentage,
			shortfallArchetypes: report.shortfallArchetypes,
			coverage: report.coverage,
		}));
	return json({ board, classLevel, topics });
}

function rejectUnknownLearningQuery(url: URL): Response | null {
	if (!url.pathname.startsWith('/api/learning/')) return null;
	const allowed =
		url.pathname === '/api/learning/current' || url.pathname === '/api/learning/next' ? new Set(['subject']) : new Set<string>();
	for (const key of url.searchParams.keys()) {
		if (!allowed.has(key)) {
			return json({ error: 'unknown_query_parameter', message: 'Unsupported query parameter.' }, 400);
		}
	}
	return null;
}

export default {
	async fetch(request, env): Promise<Response> {
		const requestUrl = new URL(request.url);
		const { pathname } = requestUrl;
		const origin = request.headers.get('origin');
		if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && origin !== requestUrl.origin) {
			return json({ error: 'forbidden_origin', message: 'Cross-origin state changes are not allowed.' }, 403);
		}
		const invalidLearningQuery = rejectUnknownLearningQuery(requestUrl);
		if (invalidLearningQuery) return invalidLearningQuery;

		if (pathname === '/api/health') {
			return json({
				service: 'home-study',
				status: 'ok',
				version: '0.1.0',
			});
		}

		if (pathname === '/api/session' && request.method === 'GET') {
			return sessionState(request, env);
		}

		if (pathname === '/api/auth/demo-login' && request.method === 'POST') {
			return demoLogin(request, env);
		}

		if (pathname === '/api/auth/demo-enrol' && request.method === 'POST') {
			return demoEnrol(request, env);
		}

		if (pathname === '/api/auth/logout' && request.method === 'POST') {
			return demoLogout(request, env);
		}

		if (pathname === '/api/students' && request.method === 'GET') {
			return listStudents(request, env);
		}

		if (pathname === '/api/learning/current' && request.method === 'GET') {
			return currentLearning(request, env);
		}

		if (pathname === '/api/learning/history' && request.method === 'GET') {
			return learningHistory(request, env);
		}

		if (pathname === '/api/learning/roadmaps' && request.method === 'GET') {
			return learningRoadmaps(request, env);
		}

		if (pathname === '/api/learning/next' && request.method === 'POST') {
			return nextLearning(request, env);
		}

		if (pathname === '/api/learning/plan' && request.method === 'GET') {
			return learnerPlan(request, env);
		}

		if (pathname === '/api/learning/warmup' && request.method === 'GET') {
			return warmupExercises(request, env);
		}

		if (pathname === '/api/learning/hero' && request.method === 'GET') {
			return learnerHero(request, env);
		}

		if (pathname === '/api/demo/classes' && request.method === 'GET') {
			return demoClassesRoute(request, env);
		}

		if (pathname === '/api/demo/class' && request.method === 'POST') {
			return demoSwitchClass(request, env);
		}

		if (pathname === '/api/demo/reset' && request.method === 'POST') {
			return demoReset(request, env);
		}

		if (pathname === '/api/board/parity' && request.method === 'GET') {
			return boardParity(request, env);
		}

		const parentHeroMatch = pathname.match(/^\/api\/parent\/learners\/([A-Za-z0-9-]+)\/hero$/);
		if (parentHeroMatch && request.method === 'GET') {
			return parentLearnerHero(request, env, parentHeroMatch[1]);
		}

		const heroRewardMatch = pathname.match(/^\/api\/parent\/learners\/([A-Za-z0-9-]+)\/hero\/rewards$/);
		if (heroRewardMatch && request.method === 'POST') {
			return parentAddHeroReward(request, env, heroRewardMatch[1]);
		}

		const heroDayMatch = pathname.match(/^\/api\/parent\/learners\/([A-Za-z0-9-]+)\/hero\/days\/(\d{4}-\d{2}-\d{2})$/);
		if (heroDayMatch && request.method === 'PUT') {
			return parentExcuseHeroDay(request, env, heroDayMatch[1], heroDayMatch[2]);
		}

		const parentPlanMatch = pathname.match(/^\/api\/parent\/learners\/([A-Za-z0-9-]+)\/plan$/);
		if (parentPlanMatch && request.method === 'GET') {
			return parentLearnerPlan(request, env, parentPlanMatch[1]);
		}

		const rescheduleMatch = pathname.match(/^\/api\/parent\/learners\/([A-Za-z0-9-]+)\/plan\/reschedule$/);
		if (rescheduleMatch && request.method === 'POST') {
			return rescheduleParentPlan(request, env, rescheduleMatch[1]);
		}

		const settingsMatch = pathname.match(/^\/api\/parent\/learners\/([A-Za-z0-9-]+)\/study-settings$/);
		if (settingsMatch && request.method === 'PUT') {
			return updateStudySettings(request, env, settingsMatch[1]);
		}

		const exercisesMatch = pathname.match(/^\/api\/parent\/learners\/([A-Za-z0-9-]+)\/exercises$/);
		if (exercisesMatch && request.method === 'GET') {
			return parentExercises(request, env, exercisesMatch[1]);
		}

		const historyMatch = pathname.match(/^\/api\/learning\/history\/([A-Za-z0-9-]+)$/);
		if (historyMatch && request.method === 'GET') {
			return learningHistoryDetail(request, env, historyMatch[1]);
		}

		const responseMatch = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9-]+)\/responses$/);
		if (responseMatch && request.method === 'PUT') {
			return saveResponse(request, env, responseMatch[1]);
		}

		const submitMatch = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9-]+)\/submit$/);
		if (submitMatch && request.method === 'POST') {
			return submitAssignment(request, env, submitMatch[1]);
		}

		const selfCheckMatch = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9-]+)\/self-check$/);
		if (selfCheckMatch && request.method === 'POST') {
			return selfCheckAssignment(request, env, selfCheckMatch[1]);
		}

		const correctionsMatch = pathname.match(/^\/api\/learning\/assignments\/([A-Za-z0-9-]+)\/corrections$/);
		if (correctionsMatch && request.method === 'POST') {
			return completeLearnerCorrections(request, env, correctionsMatch[1]);
		}

		const progressMatch = pathname.match(/^\/api\/students\/([A-Za-z0-9-]+)\/progress$/);
		if (progressMatch && request.method === 'GET') {
			return studentProgress(request, env, progressMatch[1]);
		}

		if (pathname.startsWith('/api/')) {
			return json(
				{
					error: 'not_found',
					message: 'The requested API route does not exist.',
				},
				404,
			);
		}

		return secureAssetResponse(await env.ASSETS.fetch(request));
	},
} satisfies ExportedHandler<Env>;
