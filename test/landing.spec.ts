import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

async function sha256Source(source: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
	return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

describe('Access-protected application shell', () => {
	it('sends restrictive browser security headers for the application shell', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();
		const style = page.match(/<style>([\s\S]*?)<\/style>/)?.[1];
		const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1];

		expect(style).toBeDefined();
		expect(script).toBeDefined();
		const policy = response.headers.get('content-security-policy') ?? '';
		expect(policy).toContain(`style-src 'self' 'sha256-${await sha256Source(style!)}'`);
		expect(policy).toContain(`script-src 'self' 'sha256-${await sha256Source(script!)}'`);
		expect(policy).toContain("frame-ancestors 'none'");
		expect(policy).toContain('frame-src https://www.youtube-nocookie.com');
		expect(policy).not.toContain('frame-src https://www.youtube.com');
		const scriptPolicy = policy.match(/script-src[^;]*/)?.[0] ?? '';
		expect(scriptPolicy).not.toContain("'unsafe-inline'");
		expect(scriptPolicy).not.toContain("'unsafe-eval'");
		expect(policy).toContain("style-src-attr 'unsafe-inline'");
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('referrer-policy')).toBe('no-referrer');
		expect(response.headers.get('cache-control')).toBe('no-store');
	});

	it('introduces the private family study workspace', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(response.status).toBe(200);
		expect(page).toContain('<title>Home Study</title>');
		expect(page).toContain('Private family workspace');
		expect(page).toContain('Checking secure access');
	});

	it('provides a responsive privacy-enhanced 720p assignment video player', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('data-field="video-frame"');
		expect(page).toContain('width="1280"');
		expect(page).toContain('height="720"');
		expect(page).toContain('box-sizing: content-box');
		expect(page).toContain('min-width: 200px');
		expect(page).toContain('min-height: 200px');
		expect(page).toContain('referrerpolicy="strict-origin-when-cross-origin"');
		expect(page).toContain('https://www.youtube-nocookie.com/embed/${video.id}?rel=0');
		expect(page).toContain("videoFrame.removeAttribute('src')");
		expect(page).not.toContain('allow="accelerometer; autoplay;');
		expect(page).not.toContain('root.querySelector');
	});

	it('renders warmup MCQ options by id and label, never as raw objects', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();
		const warmupRenderer = page.slice(page.indexOf('function renderWarmupCard'), page.indexOf('function revealWarmup'));

		expect(warmupRenderer).toContain('option.label');
		expect(warmupRenderer).not.toContain('String(option),');
	});

	it('keeps one-time enrolment codes out of request URLs and browser history', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain("new URLSearchParams(location.hash.slice(1)).get('demo-enrol')");
		expect(page).not.toContain("new URLSearchParams(location.search).get('demo-enrol')");
		expect(page).toContain("history.replaceState(null, '', location.pathname)");
	});

	it('contains no family identities, and no password form outside the demo panel', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();
		const lower = page.toLowerCase();

		for (const privateTerm of ['@gmail.com', 'weak in']) {
			expect(lower).not.toContain(privateTerm);
		}
		// The family path stays code-based: no native family login endpoint.
		expect(lower).not.toContain('/api/login');

		// Password inputs exist only for the evaluation demo, and only inside its
		// panel, which is hidden until the page finds no session.
		const passwordFields = page.match(/type="password"/g) ?? [];
		expect(passwordFields).toHaveLength(2);
		const panel = page.slice(page.indexOf('id="demo-signin"'), page.indexOf('<footer'));
		expect(panel.match(/type="password"/g) ?? []).toHaveLength(2);
		expect(page).toContain('id="demo-signin" class="panel" hidden');
	});

	it('builds every element from a real tag name', async () => {
		// A call like element('Save answer', …) creates a bogus tag, throws
		// InvalidCharacterError inside the render loop, and takes the question list
		// and the roadmap down with it. Only a browser run catches that, so the
		// page source is checked directly here.
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();
		const knownTags = new Set([
			'a',
			'article',
			'b',
			'button',
			'details',
			'div',
			'fieldset',
			'footer',
			'form',
			'h1',
			'h2',
			'h3',
			'h4',
			'header',
			'input',
			'label',
			'legend',
			'li',
			'ol',
			'option',
			'p',
			'section',
			'select',
			'small',
			'span',
			'strong',
			'summary',
			'time',
			'ul',
		]);

		const tags = [...page.matchAll(/element\(\s*'([^']*)'/g)].map((match) => match[1]);
		expect(tags.length).toBeGreaterThan(20);
		for (const tag of tags) {
			expect(tag, `element('${tag}') is not a valid tag name`).toMatch(/^[a-z][a-z0-9]*$/);
			expect(knownTags, `element('${tag}') is not a known element`).toContain(tag);
		}
	});

	it('contains an accessible learning workflow and parent evidence view', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="learning-workspace"');
		expect(page).toContain('id="course-roadmap"');
		expect(page).toContain('id="question-form"');
		expect(page).toContain('id="submit-assignment"');
		expect(page).toContain('id="next-assignment"');
		expect(page).toContain('id="progress-view"');
		expect(page).toContain('Corrections');
		expect(page).not.toContain('Save answer');
		expect(page).not.toContain('Your first reviewed learning plan will appear here.');
	});

	it('uses the Cloudflare Access session and keeps sign-out available throughout the family shell', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		// The page routes its calls through one fetch wrapper, so the endpoint path is the contract.
		expect(page).toContain("'/api/session'");
		expect(page).toContain("window.location.assign('/cdn-cgi/access/logout')");
		expect(page).toContain('if (familyAccessHost) logout.hidden = false');
	});

	it('never mistakes a failed family session check for a demo login', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="access-problem" class="panel" hidden');
		expect(page).toContain("const familyAccessHost = location.hostname === 'study.saneax.in'");
		expect(page).toContain('familyAccessHost ? showAccessProblem() : showDemoSignin()');
		expect(page).toContain('Use another secure email');
	});

	it('contains separate parent and student shells without account-management controls', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('<section id="dashboard" hidden>');
		expect(page).toContain('data-role="parent"');
		expect(page).toContain('data-role="student"');
		expect(page).toContain('id="student-list"');
		expect(page).toContain("'/api/students'");
		expect(page).toContain("result.user.role === 'parent'");
		expect(page).not.toContain('Add a learner');
		expect(page).not.toContain('Reset password');
	});

	it('presents the parent workspace as accessible pages instead of one long column', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="parent-workspace-tabs"');
		expect(page).toContain('role="tablist" aria-label="Parent workspace"');
		for (const tab of ['parent-tab-learners', 'parent-tab-progress', 'parent-tab-calendar', 'parent-tab-exercise']) {
			expect(page).toContain(`id="${tab}"`);
		}
		expect(page).toContain('data-workspace-panel="parent"');
		expect(page).toContain("setWorkspaceTab('parent'");
	});

	it('keeps the selected learner visible and carries the selection across parent pages', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="parent-learner-context"');
		expect(page).toContain('id="parent-learner-select"');
		expect(page).toContain('id="parent-learner-name"');
		expect(page).toContain('let activeParentLearner = null');
		expect(page).toContain('routeParentWorkspaceTab(tab.dataset.workspaceTarget)');
		expect(page).toContain('card.dataset.selected = String(activeParentLearner?.id === student.id)');
		expect(page).toContain('const learnerChanged = activeParentLearner && activeParentLearner.id !== student.id');
		expect(page).toContain("if (page === 'exercise') loadLearnerPlan(learner)");
	});

	it('keeps parent progress compact with subject filters and expandable chapter evidence', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain("element('details', undefined, 'progress-card')");
		expect(page).toContain("filters.className = 'progress-filters chip-row'");
		expect(page).toContain("element('summary', undefined, 'progress-summary')");
		expect(page).toContain("'All subjects'");
	});

	it('presents a unified student study workspace', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="student-workspace-tabs"');
		expect(page).toContain('role="tablist" aria-label="Student workspace"');
		for (const tab of ['student-tab-today', 'student-tab-course', 'student-tab-study', 'student-tab-history']) {
			expect(page).toContain(`id="${tab}"`);
		}
		expect(page).not.toContain('id="student-tab-learn"');
		expect(page).not.toContain('id="student-tab-practice"');
		expect(page).toContain('id="study-page"');
		expect(page).toContain('class="study-workbench"');
		expect(page).toContain('data-workspace-page="study"');
		expect(page).toContain('data-workspace-panel="student"');
		expect(page).toContain("setWorkspaceTab('student'");
		expect(page).toContain("prepareWorkspaceTabs('student')");
	});

	it('frames practice as learning and asks for a privacy-safe session promise', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="practice-promise"');
		expect(page).toContain('Learning, not scoring');
		expect(page).toContain('Try each question yourself first');
		expect(page).toContain("sessionStorage.getItem('home-study-practice-promise')");
		expect(page).toContain('practicePromise.showModal()');
		expect(page).toContain("sessionStorage.setItem('home-study-practice-promise', 'accepted')");
	});

	it('turns confidence and correctness into learner-facing review guidance without accusations', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('function renderConfidenceCalibration(result)');
		expect(page).toContain('Confidence check');
		expect(page).toContain('felt sure about');
		expect(page).toContain('while guessing');
		expect(page).toContain('without a confidence choice');
		expect(page).toContain('const savedConfidence = question.response?.confidence;');
		expect(page).toContain("options.dataset.confidence = selectedConfidence ? String(selectedConfidence) : '';");
		expect(page).not.toContain('question.response?.confidence || 3');
		expect(page).toContain('This is reflection for your next practice, not a judgement or an AI-use detector.');
		expect(page).not.toContain('AI cheating detected');
	});

	it('renders board-style question formats: numeric with unit, multi-select, and matching', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		// Numeric questions offer a unit field next to the value.
		expect(page).toContain("unitInput.setAttribute('aria-label', `Unit for question ${index + 1}`)");
		expect(page).toContain("question.type === 'numeric'");
		expect(page).toContain('readNumericAnswer');
		// Multiple-select renders checkboxes and returns a choices array.
		expect(page).toContain("checkbox.type = 'checkbox'");
		expect(page).toContain("question.type === 'multiple_select'");
		expect(page).toContain('{ choices: checked }');
		// Matching renders one select per left item and returns a pairs map.
		expect(page).toContain("question.type === 'matching'");
		expect(page).toContain('{ pairs }');
	});

	it('gives the learner an always-available past-exercise review page', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="student-tab-history"');
		expect(page).toContain('data-workspace-page="history"');
		expect(page).toContain('id="history-summary"');
		expect(page).toContain('id="history-list"');
		expect(page).toContain('id="history-detail"');
		expect(page).toContain('async function loadHistory(');
		expect(page).toContain('async function openHistoryAssignment(');
		expect(page).toContain("fetchJson('/api/learning/history')");
		expect(page).not.toContain('id="student-tab-review"');
	});

	it('keeps subject choice and lesson focus controls inside Study', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="study-subject-tabs"');
		expect(page).toContain('aria-label="Choose a subject to study"');
		expect(page).toContain('id="toggle-reference"');
		expect(page).toContain('Focus on questions');
		expect(page).toContain('function setReferenceVisible(');
		expect(page).toContain('openStudySubject(entry.subject)');
		expect(page).toContain('Back to today');
		expect(page).not.toContain('Open next chapter');
	});

	it('shows every practice question together with one final submission', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).not.toContain('id="question-pager"');
		expect(page).not.toContain('id="question-previous"');
		expect(page).not.toContain('id="question-next"');
		expect(page).not.toContain('function showQuestion(');
		expect(page).not.toContain('Save answer');
		expect(page).toContain('id="submit-assignment"');
	});

	it('marks the first unanswered question on submit', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('for (const [index, question] of currentAssignment.questions.entries())');
		expect(page).toContain('markIncompleteQuestion(index)');
	});

	it('exposes the study calendar controls and the exercise review view', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="plan-view"');
		expect(page).toContain('id="exercise-view"');
		expect(page).toContain('id="today-plan"');
		expect(page).toContain('Rest days');
		expect(page).toContain('Save hours and reschedule');
		expect(page).toContain('Rebuild calendar now');
		expect(page).toContain("'/api/learning/plan'");
		expect(page).toContain('/plan/reschedule');
		expect(page).toContain('/study-settings');
		expect(page).toContain('/exercises');
	});

	it('provides individual Hero Path views and correction rewards without a leaderboard', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('id="parent-tab-hero"');
		expect(page).toContain('id="parent-hero-view"');
		expect(page).toContain('id="student-tab-hero"');
		expect(page).toContain('id="student-hero-page"');
		expect(page).toContain('Hero Path');
		expect(page).toContain('/api/learning/hero');
		expect(page).toContain('/hero/days/');
		expect(page).toContain('/corrections');
		expect(page).toContain('Complete corrections');
		expect(page).not.toContain('Sibling leaderboard');
	});

	it('refreshes demo class progress immediately after a successful chapter submission', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();
		const submitHandler = page.match(/async function submitCurrentAssignment\(\) \{([\s\S]*?)\n\s*function renderLearning/);

		expect(submitHandler?.[1]).toContain('await loadDemoBar();');
	});

	it('distinguishes attempted chapters from demonstrated mastery', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('body.progress.mastered');
		expect(page).toContain('body.progress.attempted');
		expect(page).toContain('roadmap.mastered');
		expect(page).toContain('roadmap.attempted');
		expect(page).toContain("submitted: 'Needs another pass'");
		expect(page).toContain("module.mastered ? '✓'");
		expect(page).toContain('item.earned / item.possible >= 0.8');
		expect(page).not.toContain('chapters done');
	});

	it('labels scheduled minutes without claiming work is complete', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		expect(page).toContain('setProgress(todayProgress, scheduledPercent, "of today\'s minutes scheduled")');
		expect(page).toContain("setProgress(roadmapProgress, masteryPercent, 'of course mastered')");
		expect(page).not.toContain('`${clamped}% complete`');
	});

	it('supports the evaluation demo learner and the reviewed interface', async () => {
		const response = await SELF.fetch('https://study.saneax.in/');
		const page = await response.text();

		// Demo learner controls.
		expect(page).toContain('id="demo-bar"');
		// The evaluation demo signs in with a password; the family uses Access OTP.
		expect(page).toContain('id="demo-signin"');
		expect(page).toContain('id="demo-signin-form"');
		expect(page).toContain('id="demo-enrol-form"');
		expect(page).toContain('id="demo-password"');
		expect(page).toContain('/api/auth/demo-login');
		expect(page).toContain('/api/auth/demo-enrol');
		expect(page).toContain("'/api/demo/classes'");
		expect(page).toContain("'/api/demo/class'");
		expect(page).toContain("'/api/demo/reset'");
		expect(page).toContain('Evaluation demo');
		expect(page).toContain('Start fresh when switching');
		expect(page).toContain('Clear this class');

		// Interface affordances added in the UI review.
		expect(page).toContain('id="today-progress"');
		expect(page).toContain('id="roadmap-progress"');
		expect(page).toContain("element('div', undefined, 'score-ring')");
		expect(page).toContain('data-field="answer-count"');
		expect(page).toContain('class="skip-link"');
		expect(page).toContain('prefers-reduced-motion');
		expect(page).toContain('prefers-color-scheme: dark');
	});
});
